import {
  AI_BUDGETS,
  ConceptDependencySchema,
  acceptAcyclic,
  normalizeTitle,
  type Concept,
  type ConceptDependency,
  type RelationType,
} from '@study-coach/core';
import type { StudyCoachDB } from '../../db';
import { nowIso } from '../../lib/crypto';
import { deterministicUuid } from '../../lib/ids';
import { outcomeFromAiError, type AiLike, type StageOutcome } from '../../ingestion/pipeline/types';

export interface EdgeCandidate {
  from: string;
  to: string;
  relation: RelationType;
  origin: ConceptDependency['origin'];
  evidence: string;
  confidence: ConceptDependency['confidence'];
}

const CONFIDENCE_RANK = { high: 0, medium: 1, low: 2 } as const;

/**
 * Merges candidate relationships into the stored graph:
 *  - edges the student removed (`rejected`) are never re-activated;
 *  - duplicates are ignored (unique index on course+from+to+relation);
 *  - prerequisite edges are accepted in confidence order and any edge that
 *    would close a cycle is stored as `cycle_blocked` with its evidence, so it
 *    is visible for review but never used for ordering.
 */
export async function upsertEdges(db: StudyCoachDB, courseId: string, candidates: EdgeCandidate[]): Promise<{ added: number; blocked: number }> {
  // Ids are computed before the transaction: awaiting WebCrypto inside an IndexedDB transaction would let it auto-commit.
  const ids = new Map<string, string>();
  for (const c of candidates) {
    const key = `${c.from}|${c.to}|${c.relation}`;
    if (!ids.has(key)) ids.set(key, await deterministicUuid(`edge|${courseId}|${key}`));
  }
  return db.transaction('rw', db.concepts, db.conceptDependencies, async () => {
    const conceptIds = new Set((await db.concepts.where('courseId').equals(courseId).toArray()).filter((c) => c.reviewStatus !== 'rejected').map((c) => c.id));
    const existing = await db.conceptDependencies.where('courseId').equals(courseId).toArray();
    const keyOf = (from: string, to: string, relation: string) => `${from}|${to}|${relation}`;
    const known = new Set(existing.map((e) => keyOf(e.fromConceptId, e.toConceptId, e.relation)));
    // A prerequisite in the opposite direction of a rejected or existing edge is also suspicious; acyclic check covers it.
    const valid = candidates
      .filter((c) => c.from !== c.to && conceptIds.has(c.from) && conceptIds.has(c.to))
      .filter((c) => !known.has(keyOf(c.from, c.to, c.relation)))
      .sort((a, b) => CONFIDENCE_RANK[a.confidence] - CONFIDENCE_RANK[b.confidence]);
    const unique = [...new Map(valid.map((c) => [keyOf(c.from, c.to, c.relation), c])).values()];

    const activePrereqs = existing.filter((e) => e.relation === 'prerequisite' && e.status === 'active').map((e) => ({ from: e.fromConceptId, to: e.toConceptId }));
    const prereqCandidates = unique.filter((c) => c.relation === 'prerequisite');
    const { blocked } = acceptAcyclic(activePrereqs, prereqCandidates);
    const blockedSet = new Set(blocked);

    const at = nowIso();
    let added = 0;
    for (const candidate of unique) {
      await db.conceptDependencies.add(
        ConceptDependencySchema.parse({
          id: ids.get(keyOf(candidate.from, candidate.to, candidate.relation))!,
          courseId,
          fromConceptId: candidate.from,
          toConceptId: candidate.to,
          relation: candidate.relation,
          origin: candidate.origin,
          status: blockedSet.has(candidate) ? 'cycle_blocked' : 'active',
          evidence: blockedSet.has(candidate) ? `${candidate.evidence} (Not used: it would create a circular prerequisite.)`.slice(0, 500) : candidate.evidence.slice(0, 500),
          confidence: candidate.confidence,
          createdAt: at,
          updatedAt: at,
        }),
      );
      added += 1;
    }
    return { added, blocked: blocked.length };
  });
}

/** Relationships stated during extraction ("prerequisite titles"), resolved to concept ids by normalized title. */
export function extractionEdges(concepts: Concept[]): EdgeCandidate[] {
  const byName = new Map<string, Concept>();
  for (const concept of concepts) {
    byName.set(concept.normalizedTitle, concept);
    for (const alias of concept.aliases) byName.set(normalizeTitle(alias), concept);
  }
  const edges: EdgeCandidate[] = [];
  for (const concept of concepts) {
    for (const title of concept.prerequisiteCandidates) {
      const from = byName.get(normalizeTitle(title));
      if (from && from.id !== concept.id) {
        edges.push({ from: from.id, to: concept.id, relation: 'prerequisite', origin: 'extraction', evidence: `Course material presents ${from.title} as needed to understand ${concept.title}.`, confidence: 'medium' });
      }
    }
    for (const title of concept.relatedCandidates) {
      const other = byName.get(normalizeTitle(title));
      if (other && other.id !== concept.id) {
        edges.push({ from: concept.id, to: other.id, relation: 'related', origin: 'extraction', evidence: `Mentioned together with ${other.title} in the course material.`, confidence: 'low' });
      }
    }
  }
  return edges;
}

/** Maximum concepts sent to the relationship model per run (in batches of the per-request cap). */
export const MAX_RELATIONSHIP_CONCEPTS_PER_RUN = AI_BUDGETS.relationshipConceptsMax * 4;

export async function buildRelationships(db: StudyCoachDB, ai: AiLike, courseId: string, signal: AbortSignal): Promise<StageOutcome | null> {
  const course = await db.courses.get(courseId);
  const concepts = (await db.concepts.where('courseId').equals(courseId).toArray())
    .filter((c) => c.reviewStatus !== 'rejected')
    .sort((a, b) => a.topic.localeCompare(b.topic) || a.title.localeCompare(b.title));
  await upsertEdges(db, courseId, extractionEdges(concepts));
  if (concepts.length < 2) return null;

  const scope = concepts.slice(0, MAX_RELATIONSHIP_CONCEPTS_PER_RUN);
  const size = AI_BUDGETS.relationshipConceptsMax;
  for (let start = 0; start < scope.length; start += size) {
    if (signal.aborted) return { kind: 'cancelled' };
    const batch = scope.slice(start, start + size);
    if (batch.length < 2) break;
    const result = await ai.call(
      'course.infer_relationships',
      {
        courseTitle: course?.title ?? 'Course',
        concepts: batch.map((c, i) => ({ key: `C${i + 1}`, title: c.title.slice(0, 120), definition: c.canonicalDefinition.slice(0, 250), topic: c.topic.slice(0, 80) })),
      },
      { signal },
    );
    if (!result.ok) return outcomeFromAiError(result.error);
    const byKey = new Map(batch.map((c, i) => [`C${i + 1}`, c]));
    await upsertEdges(
      db,
      courseId,
      result.output.relationships.flatMap((r) => {
        const from = byKey.get(r.from);
        const to = byKey.get(r.to);
        if (!from || !to) return [];
        return [{ from: from.id, to: to.id, relation: r.type, origin: 'ai' as const, evidence: r.rationale || `Inferred by ${result.model}`, confidence: r.confidence }];
      }),
    );
  }
  return null;
}
