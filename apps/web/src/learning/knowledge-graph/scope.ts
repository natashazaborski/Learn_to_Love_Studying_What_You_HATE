import {
  AI_BUDGETS,
  ASSESSMENT_DOCUMENT_KINDS,
  ExamObjectiveSchema,
  computePriority,
  dependentCounts,
  deriveExamRelevance,
  findExclusionLines,
  foldText,
  titleTokens,
  type Concept,
  type ConceptDependency,
  type DocumentChunk,
  type ExamObjective,
  type SourceDocument,
} from '@study-coach/core';
import type { StudyCoachDB } from '../../db';
import { nowIso } from '../../lib/crypto';
import { deterministicUuid } from '../../lib/ids';
import { outcomeFromAiError, type AiLike, type StageOutcome } from '../../ingestion/pipeline/types';

const KIND_LABEL: Record<string, string> = {
  lecture_slides: 'lecture slides',
  lecture_notes: 'lecture notes',
  textbook_reading: 'readings',
  supplementary: 'supplementary material',
};

/** Splits outline chunks into request blocks within the outline budget. */
function outlineBlocks(chunks: DocumentChunk[]): Array<Array<{ chunk: DocumentChunk; text: string }>> {
  const blocks: Array<Array<{ chunk: DocumentChunk; text: string }>> = [];
  let current: Array<{ chunk: DocumentChunk; text: string }> = [];
  let size = 0;
  for (const chunk of chunks) {
    const text = chunk.text.slice(0, AI_BUDGETS.scopeOutlineTotalMaxChars);
    if (current.length >= 2 || size + text.length > AI_BUDGETS.scopeOutlineTotalMaxChars) {
      if (current.length) blocks.push(current);
      current = [];
      size = 0;
    }
    current.push({ chunk, text });
    size += text.length;
  }
  if (current.length) blocks.push(current);
  return blocks;
}

/** Reads each exam outline with the model and stores objectives with verbatim evidence. */
export async function mapExamScope(db: StudyCoachDB, ai: AiLike, courseId: string, signal: AbortSignal): Promise<StageOutcome | null> {
  const documents = (await db.documents.where('courseId').equals(courseId).toArray()).filter((d) => d.kind === 'exam_outline' && !d.excludedFromScope);
  const concepts = (await db.concepts.where('courseId').equals(courseId).toArray()).filter((c) => c.reviewStatus !== 'rejected');
  for (const document of documents) {
    const chunks = (await db.chunks.where('documentId').equals(document.id).sortBy('ordinal')).filter((c) => c.coverage !== 'needs_visual');
    const objectives: ExamObjective[] = [];
    for (const block of outlineBlocks(chunks)) {
      for (let start = 0; start === 0 || start < concepts.length; start += AI_BUDGETS.scopeConceptsMax) {
        if (signal.aborted) return { kind: 'cancelled' };
        const batch = concepts.slice(start, start + AI_BUDGETS.scopeConceptsMax);
        const result = await ai.call(
          'course.map_exam_scope',
          {
            outline: block.map((b, i) => ({
              key: `S${i + 1}`,
              location: b.chunk.page ? `Page ${b.chunk.page}` : b.chunk.slide ? `Slide ${b.chunk.slide}` : `Section ${b.chunk.ordinal + 1}`,
              text: b.text,
            })),
            concepts: batch.map((c, i) => ({ key: `C${i + 1}`, title: c.title.slice(0, 120), topic: c.topic.slice(0, 80) })),
          },
          { signal },
        );
        if (!result.ok) return outcomeFromAiError(result.error);
        for (const objective of result.output.objectives) {
          const source = block[Number(objective.sourceKey.slice(1)) - 1];
          if (!source) continue;
          objectives.push(
            ExamObjectiveSchema.parse({
              id: await deterministicUuid(`objective|${document.id}|${source.chunk.id}|${objective.statement}`),
              courseId,
              documentId: document.id,
              chunkId: source.chunk.id,
              statement: objective.statement,
              evidenceQuote: objective.evidenceQuote,
              relevance: objective.relevance,
              conceptIds: objective.conceptKeys.map((k) => batch[Number(k.slice(1)) - 1]?.id).filter((id): id is string => Boolean(id)),
              generation: { kind: 'model', provider: result.provider, model: result.model, promptVersion: result.promptVersion, schemaVersion: 1, cached: result.cached },
              createdAt: nowIso(),
            }),
          );
        }
        if (concepts.length === 0) break;
      }
    }
    // Safety net: explicit exclusions the model skipped (it sometimes omits them) are added deterministically.
    const knownQuotes = objectives.filter((o) => o.relevance === 'explicitly_excluded').map((o) => foldText(o.evidenceQuote));
    for (const chunk of chunks) {
      for (const line of findExclusionLines(chunk.text)) {
        if (knownQuotes.some((q) => q.includes(foldText(line)) || foldText(line).includes(q))) continue;
        const lineTokens = new Set(titleTokens(line));
        objectives.push(
          ExamObjectiveSchema.parse({
            id: await deterministicUuid(`objective-excluded|${document.id}|${chunk.id}|${line}`),
            courseId,
            documentId: document.id,
            chunkId: chunk.id,
            statement: line.slice(0, 600),
            evidenceQuote: line.slice(0, 1000),
            relevance: 'explicitly_excluded',
            conceptIds: concepts.filter((c) => titleTokens(c.title).length > 0 && titleTokens(c.title).every((t) => lineTokens.has(t))).map((c) => c.id).slice(0, 50),
            generation: { kind: 'deterministic', method: 'outline-exclusion-scan' },
            createdAt: nowIso(),
          }),
        );
      }
    }
    // Merge objectives that the same statement produced across concept batches.
    const merged = new Map<string, ExamObjective>();
    for (const o of objectives) {
      const prev = merged.get(o.id);
      merged.set(o.id, prev ? { ...prev, conceptIds: [...new Set([...prev.conceptIds, ...o.conceptIds])] } : o);
    }
    await db.transaction('rw', db.examObjectives, async () => {
      await db.examObjectives.where('documentId').equals(document.id).delete();
      await db.examObjectives.bulkPut([...merged.values()]);
    });
  }
  await classifyRelevance(db, courseId);
  return null;
}

/**
 * Deterministic exam relevance and provisional priority for every concept,
 * from outline objectives, prerequisites and source document kinds.
 */
export async function classifyRelevance(db: StudyCoachDB, courseId: string): Promise<void> {
  const [course, concepts, edges, objectives, documents, chunks] = await Promise.all([
    db.courses.get(courseId),
    db.concepts.where('courseId').equals(courseId).toArray(),
    db.conceptDependencies.where('courseId').equals(courseId).toArray(),
    db.examObjectives.where('courseId').equals(courseId).toArray(),
    db.documents.where('courseId').equals(courseId).toArray(),
    db.chunks.where('courseId').equals(courseId).toArray(),
  ]);
  const docs = new Map(documents.map((d) => [d.id, d] as [string, SourceDocument]));
  const chunkDoc = new Map(chunks.map((c) => [c.id, docs.get(c.documentId)]));
  const hasExamOutline = documents.some((d) => d.kind === 'exam_outline' && !d.excludedFromScope);
  const prereqs: ConceptDependency[] = edges.filter((e) => e.relation === 'prerequisite' && e.status === 'active');
  const active = concepts.filter((c) => c.reviewStatus !== 'rejected');
  const byId = new Map(active.map((c) => [c.id, c]));

  const objectivesFor = (concept: Concept, relevance: ExamObjective['relevance']) =>
    objectives.filter((o) => o.relevance === relevance && o.conceptIds.includes(concept.id)).map((o) => o.evidenceQuote);
  const explicit = new Set(active.filter((c) => objectivesFor(c, 'explicitly_examinable').length > 0 || c.examRelevanceOverride === 'EXPLICITLY_EXAMINABLE').map((c) => c.id));
  const dependents = dependentCounts(active.map((c) => c.id), prereqs.map((e) => ({ from: e.fromConceptId, to: e.toConceptId })));
  const maxDependents = Math.max(0, ...dependents.values());

  const at = nowIso();
  const updates: Concept[] = [];
  for (const concept of active) {
    const sourceDocs = concept.sources.map((s) => chunkDoc.get(s.chunkId) ?? docs.get(s.documentId)).filter((d): d is SourceDocument => Boolean(d));
    const result = deriveExamRelevance({
      hasExamOutline,
      examinableObjectives: objectivesFor(concept, 'explicitly_examinable'),
      excludedObjectives: objectivesFor(concept, 'explicitly_excluded'),
      prerequisiteFor: prereqs.filter((e) => e.fromConceptId === concept.id && explicit.has(e.toConceptId)).map((e) => byId.get(e.toConceptId)?.title ?? ''),
      previousAssessments: [...new Set(sourceDocs.filter((d) => (ASSESSMENT_DOCUMENT_KINDS as readonly string[]).includes(d.kind)).map((d) => d.title))],
      teachingDocuments: sourceDocs.filter((d) => KIND_LABEL[d.kind]).map((d) => KIND_LABEL[d.kind]!),
      onlySupplementary: sourceDocs.length > 0 && sourceDocs.every((d) => d.kind === 'supplementary'),
      ...(concept.examRelevanceOverride ? { studentOverride: concept.examRelevanceOverride } : {}),
    });
    const priority = computePriority({
      examRelevance: result.relevance,
      dependentCount: dependents.get(concept.id) ?? 0,
      maxDependentCount: maxDependents,
      objectiveCount: concept.learningObjectives.length,
      complexity: concept.complexity,
      selfConfidence: course?.selfConfidence ?? null,
    });
    updates.push({
      ...concept,
      examRelevance: result.relevance,
      examRelevanceEvidence: result.evidence.map((e) => e.slice(0, 500)).slice(0, 20),
      priorityReason: priority.reasons.join('; ').slice(0, 500),
      updatedAt: at,
    });
  }
  await db.concepts.bulkPut(updates);
}
