import { describe, expect, it } from 'vitest';
import { MASTERY_STATES } from '../constants';
import { MASTERY_STATE_LABELS, isAtLeast, masteryRank } from './mastery';

describe('mastery ordering', () => {
  it('orders states from unseen to retained', () => {
    expect(MASTERY_STATES.map(masteryRank)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(isAtLeast('EXAM_READY', 'UNDERSTOOD')).toBe(true);
    expect(isAtLeast('DEVELOPING', 'UNDERSTOOD')).toBe(false);
  });

  it('has a student-facing label for every state', () => {
    for (const state of MASTERY_STATES) expect(MASTERY_STATE_LABELS[state]).toBeTruthy();
  });
});
