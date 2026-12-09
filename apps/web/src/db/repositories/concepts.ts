import {
  ConceptDependencySchema,
  ConceptSchema,
  normalizeTitle,
  wouldCreateCycle,
  type Concept,
  type ConceptDependency,
  type ExamRelevance,
  type RelationType,
} from '@study-coach/core';
import { newId, nowIso } from '../../lib/crypto';
import type { StudyCoachDB } from '../database';
import { RepositoryError, guard } from '../errors';

export function listConcepts(db: StudyCoachDB, courseId: string, options: { includeRejected?: boolean } = {}): Promise<Concept[]> {
  return guard(async () => {
    const concepts = await db.concepts.where('courseId').equals(courseId).toArray();
    return concepts
      .filter((c) => options.includeRejected || c.reviewStatus !== 'rejected')
      .sort((a, b) => a.topic.localeCompare(b.topic) || a.title.localeCompare(b.title));
  });
}

export interface ConceptEdit {
  title?: string;
  canonicalDefinition?: string;
  plainSummary?: string;
  learningObjectives?: string[];
  keyTerms?: string[];
  topic?: string;
  examRelevanceOverride?: ExamRelevance | null;
}

/**
 * Applies a student's edits. Edited fields are recorded so reprocessing never
 * overwrites them, and the concept is marked as edited by the student.
 */
export function editConcept(db: StudyCoachDB, conceptId: string, edit: ConceptEdit): Promise<Concept> {
  return guard(() =>
    db.transaction('rw', db.concepts, async () => {
      const existing = await db.concepts.get(conceptId);
      if (!existing) throw new RepositoryError('NOT_FOUND', 'Concept not found.');
      const changed = new Set(existing.studentEditedFields);
      const next: Record<string, unknown> = { ...existing };
      for (const [key, value] of Object.entries(edit)) {
        if (value === undefined) continue;
        if (key === 'examRelevanceOverride') {
          if (value === null) delete next.examRelevanceOverride;
          else {
            next.examRelevanceOverride = value;
            next.examRelevance = value;
          }
        } else {
          next[key] = value;
        }
        changed.add(key);
      }
      if (edit.title !== undefined) {
        const normalized = normalizeTitle(edit.title);
        const clash = await db.concepts
          .where('[courseId+normalizedTitle]')
          .equals([existing.courseId, normalized])
          .filter((c) => c.id !== conceptId && c.reviewStatus !== 'rejected')
          .first();
        if (clash) throw new RepositoryError('CONFLICT', `“${clash.title}” already exists. Merge the two concepts instead.`);
        next.normalizedTitle = normalized;
        next.aliases = [...new Set([...existing.aliases, existing.title])].filter((a) => normalizeTitle(a) !== normalized).slice(0, 20);
      }
      const concept = ConceptSchema.parse({ ...next, studentEditedFields: [...changed], reviewStatus: 'edited', updatedAt: nowIso() });
      await db.concepts.put(concept);
      return concept;
    }),
  );
}

export function setConceptReviewStatus(db: StudyCoachDB, conceptId: string, reviewStatus: 'approved' | 'rejected' | 'unreviewed'): Promise<Concept> {
  return guard(() =>
    db.transaction('rw', db.concepts, async () => {
      const existing = await db.concepts.get(conceptId);
      if (!existing) throw new RepositoryError('NOT_FOUND', 'Concept not found.');
      // A rejected concept is kept (hidden) so reprocessing does not recreate it.
      const concept = ConceptSchema.parse({ ...existing, reviewStatus, updatedAt: nowIso() });
      await db.concepts.put(concept);
      return concept;
    }),
  );
}

/** A concept the student adds by hand (missing from the extraction). */
export function addStudentConcept(
  db: StudyCoachDB,
  courseId: string,
  input: { title: string; definition: string; learningObjectives: string[]; topic?: string },
): Promise<Concept> {
  return guard(() =>
    db.transaction('rw', db.courses, db.concepts, async () => {
      const course = await db.courses.get(courseId);
      if (!course) throw new RepositoryError('NOT_FOUND', 'Course not found.');
      const normalized = normalizeTitle(input.title);
      const clash = await db.concepts.where('[courseId+normalizedTitle]').equals([courseId, normalized]).first();
      if (clash) throw new RepositoryError('CONFLICT', `“${clash.title}” already exists in this course.`);
      const at = nowIso();
      const concept = ConceptSchema.parse({
        id: newId(),
        courseId,
        title: input.title,
        normalizedTitle: normalized,
        aliases: [],
        topic: input.topic ?? 'Added by you',
        canonicalDefinition: input.definition,
        plainSummary: '',
        learningObjectives: input.learningObjectives.filter((o) => o.trim()),
        facts: [],
        keyTerms: [],
        formulas: [],
        examples: [],
        sources: [],
        prerequisiteCandidates: [],
        relatedCandidates: [],
        examRelevance: 'UNKNOWN',
        examRelevanceEvidence: ['Added by you'],
        priorityReason: '',
        complexity: 2,
        estimatedMinutes: 10,
        assessmentFormats: [],
        requiresVisuals: false,
        mechanismTags: [],
        extractionWarnings: [],
        conflicts: [],
        reviewStatus: 'approved',
        origin: 'student',
        studentEditedFields: ['title', 'canonicalDefinition', 'learningObjectives'],
        mergedFromIds: [],
        isSynthetic: false,
        createdAt: at,
        updatedAt: at,
      });
      await db.concepts.add(concept);
      return concept;
    }),
  );
}

const uniq = <T>(values: T[]) => [...new Set(values)];

/**
 * Merges `sourceId` into `targetId`. Every source reference, objective, alias,
 * relationship, extraction candidate, exam objective, mastery record and
 * personalization mapping is preserved on the target. Student-edited fields of
 * the target win. Prerequisite edges that would form a cycle are blocked, not lost.
 */
export function mergeConcepts(db: StudyCoachDB, targetId: string, sourceId: string): Promise<Concept> {
  if (targetId === sourceId) return Promise.reject(new RepositoryError('CONFLICT', 'Cannot merge a concept into itself.'));
  return guard(() =>
    db.transaction(
      'rw',
      [db.concepts, db.conceptDependencies, db.conceptCandidates, db.chunks, db.examObjectives, db.masteryRecords, db.masteryEvents, db.personalizationMappings, db.mergeSuggestions],
      async () => {
        const target = await db.concepts.get(targetId);
        const source = await db.concepts.get(sourceId);
        if (!target || !source) throw new RepositoryError('NOT_FOUND', 'Concept not found.');
        if (target.courseId !== source.courseId) throw new RepositoryError('CONFLICT', 'Concepts belong to different courses.');
        const at = nowIso();
        const edited = new Set(target.studentEditedFields);
        const pick = <K extends keyof Concept>(key: K, merged: Concept[K]) => (edited.has(key) ? target[key] : merged);

        const sourceKeys = new Set(target.sources.map((s) => `${s.chunkId}|${s.excerpt}`));
        const merged = ConceptSchema.parse({
          ...target,
          aliases: uniq([...target.aliases, source.title, ...source.aliases])
            .filter((a) => normalizeTitle(a) !== target.normalizedTitle)
            .slice(0, 20),
          canonicalDefinition: pick('canonicalDefinition', target.canonicalDefinition || source.canonicalDefinition),
          plainSummary: pick('plainSummary', target.plainSummary || source.plainSummary),
          learningObjectives: pick('learningObjectives', uniq([...target.learningObjectives, ...source.learningObjectives]).slice(0, 30)),
          facts: uniq([...target.facts, ...source.facts]).slice(0, 50),
          keyTerms: pick('keyTerms', uniq([...target.keyTerms, ...source.keyTerms]).slice(0, 30)),
          formulas: uniq([...target.formulas, ...source.formulas]).slice(0, 20),
          examples: uniq([...target.examples, ...source.examples]).slice(0, 20),
          sources: [...target.sources, ...source.sources.filter((s) => !sourceKeys.has(`${s.chunkId}|${s.excerpt}`))].slice(0, 100),
          prerequisiteCandidates: uniq([...target.prerequisiteCandidates, ...source.prerequisiteCandidates]).slice(0, 30),
          relatedCandidates: uniq([...target.relatedCandidates, ...source.relatedCandidates]).slice(0, 30),
          assessmentFormats: uniq([...target.assessmentFormats, ...source.assessmentFormats]),
          mechanismTags: uniq([...target.mechanismTags, ...source.mechanismTags]).slice(0, 8),
          requiresVisuals: target.requiresVisuals || source.requiresVisuals,
          complexity: Math.max(target.complexity, source.complexity),
          estimatedMinutes: Math.max(target.estimatedMinutes, source.estimatedMinutes),
          extractionWarnings: uniq([...target.extractionWarnings, ...source.extractionWarnings]).slice(0, 50),
          conflicts: [...target.conflicts, ...source.conflicts].slice(0, 20),
          mergedFromIds: uniq([...target.mergedFromIds, source.id, ...source.mergedFromIds]).slice(0, 50),
          updatedAt: at,
        });
        await db.concepts.put(merged);

        // Re-point relationships; drop self-loops and duplicates; block prerequisite cycles.
        const edges = await db.conceptDependencies.where('courseId').equals(target.courseId).toArray();
        const keyOf = (e: Pick<ConceptDependency, 'fromConceptId' | 'toConceptId' | 'relation'>) => `${e.fromConceptId}|${e.toConceptId}|${e.relation}`;
        const kept = new Map(edges.filter((e) => e.fromConceptId !== sourceId && e.toConceptId !== sourceId).map((e) => [keyOf(e), e]));
        for (const edge of edges.filter((e) => e.fromConceptId === sourceId || e.toConceptId === sourceId)) {
          await db.conceptDependencies.delete(edge.id);
          const moved = {
            ...edge,
            fromConceptId: edge.fromConceptId === sourceId ? targetId : edge.fromConceptId,
            toConceptId: edge.toConceptId === sourceId ? targetId : edge.toConceptId,
            updatedAt: at,
          };
          if (moved.fromConceptId === moved.toConceptId || kept.has(keyOf(moved))) continue;
          if (moved.relation === 'prerequisite' && moved.status === 'active') {
            const active = [...kept.values()]
              .filter((e) => e.relation === 'prerequisite' && e.status === 'active')
              .map((e) => ({ from: e.fromConceptId, to: e.toConceptId }));
            if (wouldCreateCycle(active, { from: moved.fromConceptId, to: moved.toConceptId })) moved.status = 'cycle_blocked';
          }
          kept.set(keyOf(moved), moved);
          await db.conceptDependencies.put(ConceptDependencySchema.parse(moved));
        }

        await db.conceptCandidates.where('conceptId').equals(sourceId).modify({ conceptId: targetId });
        await db.chunks
          .where('conceptIds')
          .equals(sourceId)
          .modify((chunk) => {
            chunk.conceptIds = uniq(chunk.conceptIds.map((id) => (id === sourceId ? targetId : id)));
          });
        await db.examObjectives
          .where('conceptIds')
          .equals(sourceId)
          .modify((objective) => {
            objective.conceptIds = uniq(objective.conceptIds.map((id) => (id === sourceId ? targetId : id)));
          });
        // Mastery evidence is never discarded: events move; the target keeps its record if it has one.
        await db.masteryEvents.where('conceptId').equals(sourceId).modify({ conceptId: targetId });
        const targetMastery = await db.masteryRecords.where('[courseId+conceptId]').equals([target.courseId, targetId]).first();
        if (!targetMastery) await db.masteryRecords.where('[courseId+conceptId]').equals([target.courseId, sourceId]).modify({ conceptId: targetId });
        await db.personalizationMappings.where('conceptId').equals(sourceId).modify({ conceptId: targetId });
        await db.mergeSuggestions
          .where('courseId')
          .equals(target.courseId)
          .filter((s) => s.status === 'pending' && (s.conceptIdA === sourceId || s.conceptIdB === sourceId))
          .modify({ status: 'accepted', updatedAt: at });
        await db.concepts.delete(sourceId);
        return merged;
      },
    ),
  );
}

export function dismissMergeSuggestion(db: StudyCoachDB, suggestionId: string): Promise<void> {
  return guard(async () => {
    const updated = await db.mergeSuggestions.update(suggestionId, { status: 'dismissed', updatedAt: nowIso() });
    if (!updated) throw new RepositoryError('NOT_FOUND', 'Suggestion not found.');
  });
}

/** Adds (or re-activates) a relationship created by the student. Prerequisite cycles are refused. */
export function addRelationship(
  db: StudyCoachDB,
  courseId: string,
  fromConceptId: string,
  toConceptId: string,
  relation: RelationType,
): Promise<ConceptDependency> {
  return guard(() =>
    db.transaction('rw', db.concepts, db.conceptDependencies, async () => {
      if (fromConceptId === toConceptId) throw new RepositoryError('VALIDATION_FAILED', 'A concept cannot relate to itself.');
      const [from, to] = await Promise.all([db.concepts.get(fromConceptId), db.concepts.get(toConceptId)]);
      if (!from || !to || from.courseId !== courseId || to.courseId !== courseId) throw new RepositoryError('NOT_FOUND', 'Concept not found in this course.');
      if (relation === 'prerequisite') {
        const active = (await db.conceptDependencies.where('courseId').equals(courseId).toArray())
          .filter((e) => e.relation === 'prerequisite' && e.status === 'active')
          .map((e) => ({ from: e.fromConceptId, to: e.toConceptId }));
        if (wouldCreateCycle(active, { from: fromConceptId, to: toConceptId })) {
          throw new RepositoryError('CONFLICT', `That would create a circular prerequisite: ${to.title} already leads to ${from.title}.`);
        }
      }
      const at = nowIso();
      const existing = await db.conceptDependencies
        .where('[courseId+fromConceptId+toConceptId+relation]')
        .equals([courseId, fromConceptId, toConceptId, relation])
        .first();
      const edge = ConceptDependencySchema.parse({
        ...(existing ?? { id: newId(), courseId, fromConceptId, toConceptId, relation, createdAt: at }),
        origin: 'student',
        status: 'active',
        evidence: 'Added by you',
        confidence: 'high',
        updatedAt: at,
      });
      await db.conceptDependencies.put(edge);
      return edge;
    }),
  );
}

/** Removes a relationship. It is kept as `rejected` so reprocessing does not add it back. */
export function removeRelationship(db: StudyCoachDB, dependencyId: string): Promise<void> {
  return guard(async () => {
    const updated = await db.conceptDependencies.update(dependencyId, { status: 'rejected', updatedAt: nowIso() });
    if (!updated) throw new RepositoryError('NOT_FOUND', 'Relationship not found.');
  });
}
