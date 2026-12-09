import type { ElementJudgment, GradingRubric, ScoreSummary } from '../types';

/** Credit granted per judged result. Deterministic and configurable in one place. */
export const ELEMENT_CREDIT = {
  correct: 1,
  partial: 0.5,
  incorrect: 0,
  missing: 0,
} as const satisfies Record<ElementJudgment['result'], number>;

export class RubricScoringError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RubricScoringError';
  }
}

/**
 * Computes a score from element-level judgments. The model judges each element;
 * code computes the number (master plan §8.2). Model confidence is never used.
 *
 * Requires exactly one judgment per rubric element so that a model which skips
 * or invents elements cannot silently change a score.
 */
export function scoreRubric(rubric: GradingRubric, judgments: readonly ElementJudgment[]): ScoreSummary {
  const byId = new Map<string, ElementJudgment>();
  for (const judgment of judgments) {
    if (byId.has(judgment.elementId)) {
      throw new RubricScoringError(`Duplicate judgment for rubric element "${judgment.elementId}"`);
    }
    byId.set(judgment.elementId, judgment);
  }

  const rubricIds = new Set(rubric.elements.map((element) => element.id));
  for (const id of byId.keys()) {
    if (!rubricIds.has(id)) throw new RubricScoringError(`Judgment references unknown rubric element "${id}"`);
  }

  let earned = 0;
  let possible = 0;
  let allEssentialMet = true;
  for (const element of rubric.elements) {
    const judgment = byId.get(element.id);
    if (!judgment) throw new RubricScoringError(`Missing judgment for rubric element "${element.id}"`);
    possible += element.weight;
    earned += element.weight * ELEMENT_CREDIT[judgment.result];
    if (element.essential && judgment.result !== 'correct') allEssentialMet = false;
  }

  const fraction = Math.round((earned / possible) * 10_000) / 10_000;
  return {
    earnedWeight: earned,
    possibleWeight: possible,
    fraction,
    allEssentialMet,
    passed: allEssentialMet && fraction >= rubric.passingThreshold,
  };
}
