import { z } from 'zod';
import { LIMITS } from '../constants';
import {
  IsoDateTimeSchema,
  NonEmptyTrimmed,
  QuestionModeSchema,
  UuidSchema,
} from './common';

/**
 * A pointer into an uploaded source. Every citation the app shows must resolve
 * to a real stored chunk (master plan §4.2); invented references are rejected.
 */
export const SourceReferenceSchema = z.object({
  documentId: UuidSchema,
  chunkId: UuidSchema,
  page: z.number().int().positive().optional(),
  slide: z.number().int().positive().optional(),
  excerpt: z.string().max(LIMITS.shortTextMax * 4),
});

export const ConceptScopeSchema = z.enum(['confirmed', 'likely', 'uncertain', 'excluded']);

export const LearningObjectiveSchema = z.object({
  id: UuidSchema,
  conceptId: UuidSchema,
  statement: NonEmptyTrimmed(LIMITS.shortTextMax),
  scope: ConceptScopeSchema,
  sources: z.array(SourceReferenceSchema),
});

/** Student interest (master plan §3.3). Stored inside the learning profile. */
export const InterestSchema = z.object({
  id: UuidSchema,
  label: NonEmptyTrimmed(LIMITS.interestLabelMax),
  intensity: z.enum(['deep', 'moderate', 'casual']),
  knowledgeLevel: z.enum(['novice', 'intermediate', 'advanced', 'unknown']),
  approvedExampleContexts: z.array(NonEmptyTrimmed(LIMITS.shortTextMax)).max(20),
  provenance: z.enum(['user', 'imported', 'inferred_unconfirmed', 'synthetic']),
  confirmed: z.boolean(),
});

export const MisconceptionSchema = z.object({
  id: z.string().min(1).max(100),
  description: NonEmptyTrimmed(LIMITS.shortTextMax),
  correction: z.string().max(LIMITS.shortTextMax).optional(),
});

export const RubricElementSchema = z.object({
  id: z.string().min(1).max(100),
  description: NonEmptyTrimmed(LIMITS.shortTextMax),
  /** Relative weight. Scores are computed in code from these weights, never by the model. */
  weight: z.number().positive().max(100),
  /** Essential elements must all be met for a pass, regardless of total score. */
  essential: z.boolean(),
  acceptedVariants: z.array(z.string().max(LIMITS.shortTextMax)).max(20),
});

export const GradingRubricSchema = z
  .object({
    id: UuidSchema,
    version: z.number().int().positive(),
    elements: z.array(RubricElementSchema).min(1).max(20),
    /** Fraction of total weight required to pass (in addition to all essential elements). */
    passingThreshold: z.number().min(0).max(1),
  })
  .refine(
    (rubric) => new Set(rubric.elements.map((element) => element.id)).size === rubric.elements.length,
    { message: 'Rubric element ids must be unique', path: ['elements'] },
  );

export const ElementResultSchema = z.enum(['correct', 'partial', 'incorrect', 'missing']);

/** One rubric element as judged against the student's actual response. */
export const ElementJudgmentSchema = z.object({
  elementId: z.string().min(1).max(100),
  result: ElementResultSchema,
  /** Quoted or paraphrased evidence from the response. Never invented. */
  evidence: z.string().max(LIMITS.shortTextMax * 2),
});

export const ScoreSummarySchema = z.object({
  earnedWeight: z.number().min(0),
  possibleWeight: z.number().positive(),
  fraction: z.number().min(0).max(1),
  allEssentialMet: z.boolean(),
  passed: z.boolean(),
});

/**
 * Evidence that contributes to mastery. Discriminated on `kind` so each source
 * of evidence carries exactly the fields that make it trustworthy.
 */
export const AssessmentEvidenceSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('rubric_evaluation'),
    evaluationId: UuidSchema,
    questionId: UuidSchema,
    mode: QuestionModeSchema,
    score: ScoreSummarySchema,
    hintsUsed: z.number().int().min(0),
    answerExposed: z.boolean(),
    novelty: z.enum(['familiar', 'novel']),
    recordedAt: IsoDateTimeSchema,
  }),
  z.object({
    kind: z.literal('flashcard_review'),
    reviewRecordId: UuidSchema,
    result: z.enum(['forgot', 'hard', 'good', 'easy']),
    recallType: z.enum(['free_recall', 'recognition']),
    recordedAt: IsoDateTimeSchema,
  }),
  z.object({
    kind: z.literal('student_override'),
    note: z.string().max(LIMITS.shortTextMax),
    recordedAt: IsoDateTimeSchema,
  }),
]);
