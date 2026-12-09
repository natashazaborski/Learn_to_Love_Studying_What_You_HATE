import type { EXAM_RELEVANCE_LEVELS } from '../constants';

type ExamRelevance = (typeof EXAM_RELEVANCE_LEVELS)[number];

export interface RelevanceContext {
  /** True when at least one processed exam outline exists for the course. */
  hasExamOutline: boolean;
  /** Outline objectives mapped to this concept (verbatim evidence quotes). */
  examinableObjectives: string[];
  excludedObjectives: string[];
  /** Titles of explicitly examinable concepts that depend on this one. */
  prerequisiteFor: string[];
  /** Titles of previous assessments (exams, quizzes, …) that cite this concept. */
  previousAssessments: string[];
  /** Kinds of teaching documents citing this concept (lecture slides, notes, …). */
  teachingDocuments: string[];
  /** True when every citing chunk was assessed as supplementary material. */
  onlySupplementary: boolean;
  studentOverride?: ExamRelevance;
}

export interface RelevanceResult {
  relevance: ExamRelevance;
  evidence: string[];
}

/**
 * Deterministic exam-relevance classification (Phase 02 §15). Every result
 * carries human-readable evidence. Previous assessments are evidence of
 * question style and past coverage, never proof of future exam content.
 */
export function deriveExamRelevance(ctx: RelevanceContext): RelevanceResult {
  const evidence: string[] = [];
  for (const quote of ctx.examinableObjectives) evidence.push(`Exam outline: “${quote}”`);
  for (const quote of ctx.excludedObjectives) evidence.push(`Exam outline excludes: “${quote}”`);
  if (ctx.prerequisiteFor.length > 0) evidence.push(`Prerequisite for examinable concept(s): ${ctx.prerequisiteFor.slice(0, 3).join(', ')}`);
  if (ctx.previousAssessments.length > 0) {
    evidence.push(`Appears in previous assessment material (${ctx.previousAssessments.slice(0, 3).join(', ')}); this shows past coverage, not guaranteed exam content`);
  }

  if (ctx.studentOverride) {
    return { relevance: ctx.studentOverride, evidence: ['Set by you', ...evidence] };
  }
  if (ctx.excludedObjectives.length > 0 && ctx.examinableObjectives.length === 0) {
    return { relevance: 'EXPLICITLY_EXCLUDED', evidence };
  }
  if (ctx.examinableObjectives.length > 0) return { relevance: 'EXPLICITLY_EXAMINABLE', evidence };
  if (ctx.onlySupplementary) {
    return { relevance: 'SUPPLEMENTARY', evidence: [...evidence, 'Only found in material assessed as supplementary'] };
  }
  if (ctx.hasExamOutline) {
    if (ctx.prerequisiteFor.length > 0 || ctx.previousAssessments.length > 0) return { relevance: 'LIKELY_RELEVANT', evidence };
    return { relevance: 'UNKNOWN', evidence: [...evidence, 'Not matched to any exam outline objective; check whether it is in scope'] };
  }
  if (ctx.teachingDocuments.length > 0 || ctx.previousAssessments.length > 0) {
    return {
      relevance: 'LIKELY_RELEVANT',
      evidence: [
        ...evidence,
        `Provisional: covered in your course material (${[...new Set(ctx.teachingDocuments)].slice(0, 3).join(', ') || 'assessments'}). Upload an exam outline to confirm scope`,
      ],
    };
  }
  return { relevance: 'UNKNOWN', evidence: [...evidence, 'No evidence about exam scope yet'] };
}
