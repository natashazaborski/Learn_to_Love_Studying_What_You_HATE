import type { EXAM_RELEVANCE_LEVELS } from '../constants';

type ExamRelevance = (typeof EXAM_RELEVANCE_LEVELS)[number];

/** Weights for the provisional priority score. All configurable in one place. */
export const PRIORITY_WEIGHTS = {
  relevance: {
    EXPLICITLY_EXAMINABLE: 1,
    LIKELY_RELEVANT: 0.7,
    UNKNOWN: 0.5,
    SUPPLEMENTARY: 0.25,
    EXPLICITLY_EXCLUDED: 0,
  } satisfies Record<ExamRelevance, number>,
  prerequisite: 0.3,
  objectives: 0.15,
  complexity: 0.2,
  confidenceGap: 0.15,
} as const;

export interface PriorityInput {
  examRelevance: ExamRelevance;
  /** How many concepts depend on this one (transitively). */
  dependentCount: number;
  maxDependentCount: number;
  objectiveCount: number;
  complexity: number;
  /** Student's self-reported course confidence 1–5, or null when not given. */
  selfConfidence: number | null;
}

export interface PriorityResult {
  score: number;
  band: 'high' | 'medium' | 'low' | 'excluded';
  reasons: string[];
}

/**
 * Provisional attention priority (Phase 02 §15). It ranks concepts for review;
 * it is not a prediction of exam content or of the student's grade. Term
 * frequency across documents is deliberately not an input.
 */
export function computePriority(input: PriorityInput): PriorityResult {
  const w = PRIORITY_WEIGHTS;
  const relevance = w.relevance[input.examRelevance];
  if (relevance === 0) return { score: 0, band: 'excluded', reasons: ['Explicitly excluded from the exam'] };

  const prerequisiteValue = input.maxDependentCount > 0 ? input.dependentCount / input.maxDependentCount : 0;
  const objectivesValue = Math.min(input.objectiveCount, 6) / 6;
  const complexityValue = (Math.min(Math.max(input.complexity, 1), 5) - 1) / 4;
  const confidenceGap = input.selfConfidence === null ? 0.5 : (5 - input.selfConfidence) / 4;

  const score =
    relevance *
    (1 +
      w.prerequisite * prerequisiteValue +
      w.objectives * objectivesValue +
      w.complexity * complexityValue +
      w.confidenceGap * confidenceGap);
  const rounded = Math.round(score * 1000) / 1000;

  const reasons: string[] = [];
  if (input.examRelevance === 'EXPLICITLY_EXAMINABLE') reasons.push('Listed in the exam scope');
  if (input.examRelevance === 'LIKELY_RELEVANT') reasons.push('Likely relevant to the exam');
  if (input.examRelevance === 'SUPPLEMENTARY') reasons.push('Supplementary material');
  if (input.examRelevance === 'UNKNOWN') reasons.push('Exam relevance not yet known');
  if (input.dependentCount > 0) reasons.push(`Foundation for ${input.dependentCount} other concept${input.dependentCount === 1 ? '' : 's'}`);
  if (input.complexity >= 4) reasons.push('Estimated to be complex (provisional)');
  if (input.objectiveCount >= 4) reasons.push(`${input.objectiveCount} learning objectives`);

  const band = rounded >= 1.05 ? 'high' : rounded >= 0.65 ? 'medium' : 'low';
  return { score: rounded, band, reasons };
}
