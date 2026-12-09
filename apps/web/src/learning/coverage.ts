import type {
  ChunkCoverage,
  Concept,
  ConceptDependency,
  ConceptMergeSuggestion,
  DocumentChunk,
  ExamObjective,
  LocalJob,
  MasteryRecord,
  SourceDocument,
} from '@study-coach/core';

/**
 * Course coverage audit (Phase 02 §16). Four deliberately separate measures:
 *  1. document processing completeness,
 *  2. exam objective mapping,
 *  3. course concept coverage (is every meaningful chunk accounted for?),
 *  4. student mastery.
 * A course can be fully processed while the student has learned nothing, so
 * these are never combined into a single "readiness" number.
 */
export interface CoverageReport {
  documents: {
    total: number;
    completed: number;
    inProgress: number;
    partial: number;
    failed: number;
    cancelled: number;
    requiresVisual: number;
    perDocument: Array<{
      id: string;
      title: string;
      status: SourceDocument['status'];
      chunks: number;
      accounted: number;
      byCoverage: Partial<Record<ChunkCoverage, number>>;
      visualRegions: number;
    }>;
  };
  examObjectives: {
    hasOutline: boolean;
    total: number;
    mapped: number;
    excluded: number;
    unmapped: string[];
  };
  concepts: {
    meaningfulChunks: number;
    accountedChunks: number;
    byCoverage: Record<ChunkCoverage, number>;
    needingFurtherExtraction: number;
    totalConcepts: number;
    unsourcedConcepts: number;
  };
  mastery: {
    totalConcepts: number;
    /** Concepts with any recorded assessment evidence. Zero until the tutoring engine exists. */
    assessedConcepts: number;
  };
  unresolved: {
    sourceConflicts: number;
    pendingMergeSuggestions: number;
    blockedPrerequisites: number;
    failedJobs: number;
  };
}

const ACCOUNTED: ReadonlySet<ChunkCoverage> = new Set(['contributed', 'exam_scope', 'supplementary', 'assessment_only', 'administrative', 'duplicate', 'excluded']);

export function computeCoverageReport(input: {
  documents: SourceDocument[];
  chunks: DocumentChunk[];
  concepts: Concept[];
  objectives: ExamObjective[];
  dependencies: ConceptDependency[];
  suggestions: ConceptMergeSuggestion[];
  jobs: LocalJob[];
  mastery: MasteryRecord[];
}): CoverageReport {
  const activeConcepts = input.concepts.filter((c) => c.reviewStatus !== 'rejected');
  const byCoverage = Object.fromEntries(
    (['pending', 'contributed', 'exam_scope', 'supplementary', 'assessment_only', 'administrative', 'duplicate', 'needs_visual', 'failed', 'excluded'] as ChunkCoverage[]).map((k) => [k, 0]),
  ) as Record<ChunkCoverage, number>;
  // Tiny fragments (e.g. a lone title) are not "meaningful" for coverage.
  const meaningful = input.chunks.filter((c) => c.tokenEstimate >= 8);
  for (const chunk of meaningful) byCoverage[chunk.coverage] += 1;

  const perDocument = input.documents.map((d) => {
    const chunks = meaningful.filter((c) => c.documentId === d.id);
    const counts: Partial<Record<ChunkCoverage, number>> = {};
    for (const chunk of chunks) counts[chunk.coverage] = (counts[chunk.coverage] ?? 0) + 1;
    return {
      id: d.id,
      title: d.title,
      status: d.status,
      chunks: chunks.length,
      accounted: chunks.filter((c) => ACCOUNTED.has(c.coverage)).length,
      byCoverage: counts,
      visualRegions: d.visualRegions.length,
    };
  });
  const status = (s: SourceDocument['status'][]) => input.documents.filter((d) => s.includes(d.status)).length;
  const hasOutline = input.documents.some((d) => d.kind === 'exam_outline' && !d.excludedFromScope);
  const objectives = input.objectives;

  return {
    documents: {
      total: input.documents.length,
      completed: status(['completed']),
      inProgress: status(['uploaded', 'parsing', 'parsed', 'awaiting_ai', 'extracting_concepts']),
      partial: status(['partially_processed']),
      failed: status(['failed']),
      cancelled: status(['cancelled']),
      requiresVisual: input.documents.filter((d) => d.requiresVisualExtraction).length,
      perDocument,
    },
    examObjectives: {
      hasOutline,
      total: objectives.length,
      mapped: objectives.filter((o) => o.conceptIds.length > 0).length,
      excluded: objectives.filter((o) => o.relevance === 'explicitly_excluded').length,
      unmapped: objectives.filter((o) => o.conceptIds.length === 0).map((o) => o.statement),
    },
    concepts: {
      meaningfulChunks: meaningful.length,
      accountedChunks: meaningful.filter((c) => ACCOUNTED.has(c.coverage)).length,
      byCoverage,
      needingFurtherExtraction: meaningful.filter((c) => c.coverage === 'pending' && c.status === 'extracted').length,
      totalConcepts: activeConcepts.length,
      unsourcedConcepts: activeConcepts.filter((c) => c.sources.length === 0).length,
    },
    mastery: {
      totalConcepts: activeConcepts.length,
      assessedConcepts: input.mastery.filter((m) => m.state !== 'UNSEEN' && activeConcepts.some((c) => c.id === m.conceptId)).length,
    },
    unresolved: {
      sourceConflicts: activeConcepts.reduce((sum, c) => sum + c.conflicts.length, 0),
      pendingMergeSuggestions: input.suggestions.filter((s) => s.status === 'pending').length,
      blockedPrerequisites: input.dependencies.filter((d) => d.status === 'cycle_blocked').length,
      failedJobs: input.jobs.filter((j) => j.status === 'failed').length,
    },
  };
}
