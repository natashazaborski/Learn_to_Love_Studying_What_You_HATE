import { MASTERY_STATES } from '../constants';
import type { MasteryState } from '../types';

/**
 * Ordering helpers for mastery states. The full transition rules (thresholds,
 * evidence requirements, demotion on failure) arrive with the learning engine;
 * this module only fixes the ordering contract those rules will rely on.
 */

export function masteryRank(state: MasteryState): number {
  return MASTERY_STATES.indexOf(state);
}

export function isAtLeast(state: MasteryState, minimum: MasteryState): boolean {
  return masteryRank(state) >= masteryRank(minimum);
}

/** Students are presented with labels, not raw enum values. */
export const MASTERY_STATE_LABELS: Record<MasteryState, string> = {
  UNSEEN: 'Not started',
  INTRODUCED: 'Introduced',
  DEVELOPING: 'Developing',
  UNDERSTOOD: 'Understood',
  EXAM_READY: 'Exam-ready',
  RETAINED: 'Retained',
};
