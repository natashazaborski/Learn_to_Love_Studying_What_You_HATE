import {
  AI_BUDGETS,
  ConceptMergeSuggestionSchema,
  ConceptSchema,
  compareConcepts,
  jaccard,
  normalizeTitle,
  titleTokens,
  type Concept,
  type ConceptCandidate,
  type GenerationProvenance,
} from '@study-coach/core';
import { mergeConcepts, type StudyCoachDB } from '../../db';
import { newId, nowIso } from '../../lib/crypto';
import { deterministicUuid } from '../../lib/ids';
import type { AiLike, StageOutcome } from '../../ingestion/pipeline/types';
import { outcomeFromAiError } from '../../ingestion/pipeline/types';

const uniq = <T>(values: T[]) => [...new Set(values)];

/** Fields of a concept that come from extraction and may be filled from a candidate. */
function applyCandidate(concept: Concept, candidate: ConceptCandidate): Concept {
  const edited = new Set(concept.studentEditedFields);
  const keep = <K extends keyof Concept>(key: K, next: Concept[K]): Concept[K] => (edited.has(key) ? concept[key] : next);
  const sourceKeys = new Set(concept.sources.map((s) => `${s.chunkId}|${s.excerpt}`));
  const conflicts = [...concept.conflicts];
  if (
    concept.canonicalDefinition &&
    candidate.definition &&
    jaccard(titleTokens(concept.canonicalDefinition), titleTokens(candidate.definition)) < 0.25 &&
    !conflicts.some((c) => c.chunkIds.includes(candidate.chunkIds[0]!))
  ) {
    conflicts.push({
      description: `Sources describe “${concept.title}” differently. Check which definition your course uses: “${candidate.definition.slice(0, 200)}”`,
      chunkIds: candidate.chunkIds.slice(0, 10),
    });
  }
  return {
    ...concept,
    canonicalDefinition: keep('canonicalDefinition', concept.canonicalDefinition || candidate.definition),
    plainSummary: keep('plainSummary', concept.plainSummary || candidate.plainSummary),
    topic: keep('topic', concept.topic || candidate.topic),
    learningObjectives: keep('learningObjectives', uniq([...concept.learningObjectives, ...candidate.learningObjectives.filter((o) => o.trim())]).slice(0, 30)),
    facts: uniq([...concept.facts, ...candidate.keyFacts.filter(Boolean)]).slice(0, 50),
    keyTerms: keep('keyTerms', uniq([...concept.keyTerms, ...candidate.keyTerms.filter(Boolean)]).slice(0, 30)),
    formulas: uniq([...concept.formulas, ...candidate.formulas.filter(Boolean)]).slice(0, 20),
    examples: uniq([...concept.examples, ...candidate.examples.filter(Boolean)]).slice(0, 20),
    sources: [...concept.sources, ...candidate.sources.filter((s) => !sourceKeys.has(`${s.chunkId}|${s.excerpt}`))].slice(0, 100),
    prerequisiteCandidates: uniq([...concept.prerequisiteCandidates, ...candidate.prerequisiteTitles]).slice(0, 30),
    relatedCandidates: uniq([...concept.relatedCandidates, ...candidate.relatedTitles]).slice(0, 30),
    assessmentFormats: uniq([...concept.assessmentFormats, ...candidate.assessmentFormats]),
    mechanismTags: uniq([...concept.mechanismTags, ...candidate.mechanismTags]).slice(0, 8),
    requiresVisuals: concept.requiresVisuals || candidate.requiresDiagram,
    complexity: Math.max(concept.complexity, candidate.complexity),
    estimatedMinutes: Math.max(concept.estimatedMinutes, candidate.estimatedMinutes),
    extractionWarnings: uniq([...concept.extractionWarnings, ...candidate.uncertainties]).slice(0, 50),
    conflicts: conflicts.slice(0, 20),
    updatedAt: nowIso(),
  };
}

function conceptFromCandidate(candidate: ConceptCandidate, isSynthetic: boolean): Concept {
  const at = nowIso();
  return ConceptSchema.parse({
    id: newId(),
    courseId: candidate.courseId,
    title: candidate.title,
    normalizedTitle: candidate.normalizedTitle,
    aliases: [],
    topic: candidate.topic,
    canonicalDefinition: candidate.definition,
    plainSummary: candidate.plainSummary,
    learningObjectives: uniq(candidate.learningObjectives.filter((o) => o.trim())),
    facts: candidate.keyFacts.filter(Boolean),
    keyTerms: uniq(candidate.keyTerms.filter(Boolean)),
    formulas: candidate.formulas.filter(Boolean),
    examples: candidate.examples.filter(Boolean),
    sources: candidate.sources,
    prerequisiteCandidates: candidate.prerequisiteTitles,
    relatedCandidates: candidate.relatedTitles,
    examRelevance: 'UNKNOWN',
    examRelevanceEvidence: [],
    priorityReason: '',
    complexity: candidate.complexity,
    estimatedMinutes: candidate.estimatedMinutes,
    assessmentFormats: uniq(candidate.assessmentFormats),
    requiresVisuals: candidate.requiresDiagram,
    mechanismTags: candidate.mechanismTags,
    extractionWarnings: candidate.uncertainties,
    conflicts: [],
    reviewStatus: 'unreviewed',
    origin: 'extracted',
    studentEditedFields: [],
    mergedFromIds: [],
    isSynthetic,
    createdAt: at,
    updatedAt: at,
  });
}

/**
 * Step 1 (deterministic, no AI): attach every unassigned candidate to an
 * existing concept with the same normalized title or alias, or create a new
 * concept. Rejected concepts absorb their candidates so they stay rejected.
 * Student-edited fields are never overwritten. Idempotent: a candidate is
 * assigned exactly once, in the same transaction that updates the concept.
 */
export async function assignCandidates(db: StudyCoachDB, courseId: string): Promise<{ created: number; attached: number }> {
  return db.transaction('rw', [db.courses, db.concepts, db.conceptCandidates, db.chunks], async () => {
    const course = await db.courses.get(courseId);
    const candidates = (await db.conceptCandidates.where('courseId').equals(courseId).toArray())
      .filter((c) => c.conceptId === null)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
    if (candidates.length === 0) return { created: 0, attached: 0 };
    const concepts = new Map((await db.concepts.where('courseId').equals(courseId).toArray()).map((c) => [c.id, c]));
    const byName = new Map<string, string>();
    for (const concept of concepts.values()) {
      byName.set(concept.normalizedTitle, concept.id);
      for (const alias of concept.aliases) if (!byName.has(normalizeTitle(alias))) byName.set(normalizeTitle(alias), concept.id);
    }
    let created = 0;
    let attached = 0;
    const chunkConcepts = new Map<string, Set<string>>();
    for (const candidate of candidates) {
      const existingId = byName.get(candidate.normalizedTitle);
      let concept: Concept;
      if (existingId) {
        concept = applyCandidate(concepts.get(existingId)!, candidate);
        attached += 1;
      } else {
        concept = conceptFromCandidate(candidate, course?.isSynthetic ?? false);
        byName.set(concept.normalizedTitle, concept.id);
        created += 1;
      }
      concepts.set(concept.id, concept);
      await db.conceptCandidates.update(candidate.id, { conceptId: concept.id });
      for (const chunkId of candidate.chunkIds) {
        const set = chunkConcepts.get(chunkId) ?? new Set();
        set.add(concept.id);
        chunkConcepts.set(chunkId, set);
      }
    }
    await db.concepts.bulkPut([...concepts.values()].map((c) => ConceptSchema.parse(c)));
    const at = nowIso();
    for (const [chunkId, ids] of chunkConcepts) {
      await db.chunks.where('id').equals(chunkId).modify((chunk) => {
        chunk.conceptIds = uniq([...chunk.conceptIds, ...ids]);
        if (chunk.conceptIds.length > 0) chunk.coverage = 'contributed';
        chunk.updatedAt = at;
      });
    }
    return { created, attached };
  });
}

export const pairKeyOf = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

/** Maximum ambiguous pairs sent to the model per run; the rest become review suggestions. */
export const MAX_AI_PAIRS_PER_RUN = AI_BUDGETS.consolidationPairsMax * 4;

/**
 * Step 2: find ambiguous pairs deterministically and ask the model only about
 * those. "same_concept" merges automatically unless the student already
 * reviewed either concept; "uncertain" (or any pair beyond the per-run cap)
 * becomes a suggestion for the student; "distinct" is remembered so the pair is
 * never sent again.
 */
export async function resolveAmbiguousPairs(db: StudyCoachDB, ai: AiLike, courseId: string, signal: AbortSignal): Promise<StageOutcome | null> {
  const concepts = (await db.concepts.where('courseId').equals(courseId).toArray()).filter((c) => c.reviewStatus !== 'rejected');
  const decided = new Set((await db.mergeSuggestions.where('courseId').equals(courseId).toArray()).map((s) => s.pairKey));
  const pairs: Array<[Concept, Concept]> = [];
  for (let i = 0; i < concepts.length; i += 1) {
    for (let j = i + 1; j < concepts.length; j += 1) {
      const a = concepts[i]!;
      const b = concepts[j]!;
      if (decided.has(pairKeyOf(a.id, b.id))) continue;
      if (compareConcepts({ title: a.title, aliases: a.aliases, definition: a.canonicalDefinition }, { title: b.title, aliases: b.aliases, definition: b.canonicalDefinition }) === 'ambiguous') {
        pairs.push([a, b]);
      }
    }
  }
  if (pairs.length === 0) return null;

  const toAsk = pairs.slice(0, MAX_AI_PAIRS_PER_RUN);
  const overflow = pairs.slice(MAX_AI_PAIRS_PER_RUN);
  const store = async (a: Concept, b: Concept, decision: 'same_concept' | 'uncertain' | 'distinct', reason: string, status: 'pending' | 'accepted' | 'dismissed', generation: GenerationProvenance) => {
    const pairKey = pairKeyOf(a.id, b.id);
    const at = nowIso();
    await db.mergeSuggestions.put(
      ConceptMergeSuggestionSchema.parse({
        id: await deterministicUuid(`merge|${courseId}|${pairKey}`),
        courseId,
        conceptIdA: a.id,
        conceptIdB: b.id,
        pairKey,
        decision,
        reason: reason.slice(0, 500),
        status,
        generation,
        createdAt: at,
        updatedAt: at,
      }),
    );
  };

  for (let start = 0; start < toAsk.length; start += AI_BUDGETS.consolidationPairsMax) {
    if (signal.aborted) return { kind: 'cancelled' };
    const batch = toAsk.slice(start, start + AI_BUDGETS.consolidationPairsMax);
    const result = await ai.call(
      'course.consolidate_concepts',
      {
        pairs: batch.map(([a, b], i) => ({
          pairKey: `P${i + 1}`,
          a: { title: a.title, definition: a.canonicalDefinition.slice(0, 400), topic: a.topic.slice(0, 80) },
          b: { title: b.title, definition: b.canonicalDefinition.slice(0, 400), topic: b.topic.slice(0, 80) },
        })),
      },
      { signal },
    );
    if (!result.ok) return outcomeFromAiError(result.error);
    const generation: GenerationProvenance = {
      kind: 'model',
      provider: result.provider,
      model: result.model,
      promptVersion: result.promptVersion,
      schemaVersion: 1,
      cached: result.cached,
    };
    for (const decision of result.output.decisions) {
      const pair = batch[Number(decision.pairKey.slice(1)) - 1];
      if (!pair) continue;
      const [a, b] = pair;
      const [current, other] = await Promise.all([db.concepts.get(a.id), db.concepts.get(b.id)]);
      if (!current || !other) continue; // already merged earlier in this run
      if (decision.decision === 'same_concept') {
        const studentReviewed = current.reviewStatus !== 'unreviewed' || other.reviewStatus !== 'unreviewed';
        if (studentReviewed) {
          await store(current, other, 'same_concept', `${decision.reason} (not merged automatically because you reviewed one of them)`, 'pending', generation);
          continue;
        }
        // Keep the better-sourced concept; adopt the model's preferred title only if it is one of the two titles.
        const [target, source] = current.sources.length >= other.sources.length ? [current, other] : [other, current];
        await store(current, other, 'same_concept', decision.reason, 'accepted', generation);
        await mergeConcepts(db, target.id, source.id);
      } else if (decision.decision === 'uncertain') {
        await store(current, other, 'uncertain', decision.reason || 'The model was not sure; please review.', 'pending', generation);
      } else {
        await store(current, other, 'distinct', decision.reason, 'dismissed', generation);
      }
    }
  }
  for (const [a, b] of overflow) {
    await store(a, b, 'uncertain', 'Similar titles; not sent to the AI to save quota. Please review.', 'pending', { kind: 'deterministic', method: 'title-similarity' });
  }
  return null;
}
