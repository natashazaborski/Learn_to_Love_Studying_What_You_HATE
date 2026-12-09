import { z } from 'zod';
import {
  ASSESSMENT_FORMATS,
  LEARNING_ACTIONS,
  MASTERY_STATES,
  QUESTION_MODES,
  SESSION_PHASES,
} from '../constants';

export const UuidSchema = z.uuid();
export const IsoDateTimeSchema = z.iso.datetime({ offset: true });
/** Calendar day in YYYY-MM-DD form. */
export const IsoDateSchema = z.iso.date();
export const Sha256HexSchema = z.string().regex(/^[a-f0-9]{64}$/, 'Expected a lowercase SHA-256 hex digest');

export const TimestampsShape = {
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
};

/** IANA timezone validated through the runtime's Intl implementation. */
export const TimeZoneSchema = z.string().refine((value) => {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}, 'Unknown IANA timezone');

export const NonEmptyTrimmed = (max: number) => z.string().trim().min(1).max(max);

export const MasteryStateSchema = z.enum(MASTERY_STATES);
export const LearningActionSchema = z.enum(LEARNING_ACTIONS);
export const AssessmentFormatSchema = z.enum(ASSESSMENT_FORMATS);
export const QuestionModeSchema = z.enum(QUESTION_MODES);
export const SessionPhaseSchema = z.enum(SESSION_PHASES);
