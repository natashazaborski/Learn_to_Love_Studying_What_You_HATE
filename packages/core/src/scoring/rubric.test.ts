import { describe, expect, it } from 'vitest';
import type { ElementJudgment, GradingRubric } from '../types';
import { RubricScoringError, scoreRubric } from './rubric';

const rubric: GradingRubric = {
  id: '00000000-0000-4000-8000-000000000001',
  version: 1,
  passingThreshold: 0.7,
  elements: [
    { id: 'demand', description: 'Demand rises', weight: 2, essential: true, acceptedVariants: [] },
    { id: 'capacity', description: 'Capacity limited', weight: 1, essential: false, acceptedVariants: [] },
    { id: 'general', description: 'General price level', weight: 1, essential: true, acceptedVariants: [] },
  ],
};

const judge = (demand: ElementJudgment['result'], capacity: ElementJudgment['result'], general: ElementJudgment['result']) => [
  { elementId: 'demand', result: demand, evidence: '' },
  { elementId: 'capacity', result: capacity, evidence: '' },
  { elementId: 'general', result: general, evidence: '' },
];

describe('scoreRubric', () => {
  it('passes a fully correct answer', () => {
    expect(scoreRubric(rubric, judge('correct', 'correct', 'correct'))).toEqual({
      earnedWeight: 4,
      possibleWeight: 4,
      fraction: 1,
      allEssentialMet: true,
      passed: true,
    });
  });

  it('weights elements and gives half credit for partial answers', () => {
    const score = scoreRubric(rubric, judge('correct', 'partial', 'correct'));
    expect(score.earnedWeight).toBe(3.5);
    expect(score.fraction).toBe(0.875);
    expect(score.passed).toBe(true);
  });

  it('fails when an essential element is missing even if the fraction clears the threshold', () => {
    const score = scoreRubric(rubric, judge('correct', 'correct', 'missing'));
    expect(score.fraction).toBe(0.75);
    expect(score.allEssentialMet).toBe(false);
    expect(score.passed).toBe(false);
  });

  it('treats partial credit on an essential element as not met', () => {
    expect(scoreRubric(rubric, judge('partial', 'correct', 'correct')).allEssentialMet).toBe(false);
  });

  it('rejects judgments that skip, duplicate or invent rubric elements', () => {
    expect(() => scoreRubric(rubric, judge('correct', 'correct', 'correct').slice(0, 2))).toThrow(RubricScoringError);
    expect(() => scoreRubric(rubric, [...judge('correct', 'correct', 'correct'), { elementId: 'demand', result: 'correct', evidence: '' }])).toThrow(
      /Duplicate/,
    );
    expect(() => scoreRubric(rubric, [...judge('correct', 'correct', 'correct'), { elementId: 'bonus', result: 'correct', evidence: '' }])).toThrow(
      /unknown/,
    );
  });
});
