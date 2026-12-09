/**
 * Persisted record schemas (master plan §10.1). Every record that the browser
 * writes to IndexedDB is validated against one of these before the write.
 *
 * Ownership model (enforced by repository logic, not by IndexedDB):
 *   Workspace ─┬─ LearningProfile (1:1, interests embedded)
 *              ├─ ApplicationSettings (1:1)
 *              └─ Course ─┬─ SourceDocument ── DocumentBlob, DocumentChunk
 *                         ├─ Exam ── AvailabilityWindow, StudyPlan ── StudyBlock
 *                         ├─ Concept ── ConceptDependency, MasteryRecord, MasteryEvent
 *                         ├─ StudySession, Question ── StudentResponse ── Evaluation
 *                         ├─ Flashcard ── ReviewRecord
 *                         └─ AnalogyPerformance
 * Every course-owned record carries `courseId` so deletion can cascade
 * atomically. LocalJob and ModelUsage are workspace-level operational records.
 */
import { z } from 'zod';
import { LIMITS } from '../constants';
import {
  AssessmentFormatSchema,
  IsoDateSchema,
  IsoDateTimeSchema,
  LearningActionSchema,
  MasteryStateSchema,
  NonEmptyTrimmed,
  QuestionModeSchema,
  SessionPhaseSchema,
  Sha256HexSchema,
  TimeZoneSchema,
  TimestampsShape,
  UuidSchema,
} from './common';
import {
  AssessmentEvidenceSchema,
  ConceptScopeSchema,
  ElementJudgmentSchema,
  GradingRubricSchema,
  InterestSchema,
  MisconceptionSchema,
  ScoreSummarySchema,
  SourceReferenceSchema,
} from './learning';
import { ProviderErrorSchema, ProviderIdSchema } from './ai';

const PercentSchema = z.number().min(0).max(100);

// ---------------------------------------------------------------- workspace

export const WorkspaceSchema = z.strictObject({
  id: UuidSchema,
  /** Data schema version the workspace was last written with. */
  schemaVersion: z.number().int().positive(),
  ...TimestampsShape,
});

export const LearningProfileSchema = z.strictObject({
  id: UuidSchema,
  workspaceId: UuidSchema,
  interests: z.array(InterestSchema).max(LIMITS.interestsMax),
  preferences: z.array(NonEmptyTrimmed(LIMITS.shortTextMax)).max(30),
  excludedTopics: z.array(NonEmptyTrimmed(LIMITS.shortTextMax)).max(30),
  goals: z.array(NonEmptyTrimmed(LIMITS.shortTextMax)).max(30),
  /** Students can switch personalization off entirely. */
  personalizationEnabled: z.boolean(),
  source: z.enum(['manual', 'imported', 'interview', 'synthetic']),
  /** Optional raw imported Markdown. Untrusted data; kept locally only. */
  rawProfileMarkdown: z.string().max(LIMITS.longTextMax * 2).optional(),
  ...TimestampsShape,
});

/**
 * Local preferences and consent. `.strictObject` guarantees that no unknown
 * field (for example an API key) can ever be persisted through this schema.
 */
export const ApplicationSettingsSchema = z.strictObject({
  workspaceId: UuidSchema,
  theme: z.enum(['system', 'light', 'dark']),
  /** The student acknowledged that live AI requests send selected content to a provider. */
  cloudProcessingAcknowledgedAt: IsoDateTimeSchema.nullable(),
  persistentStorageRequestedAt: IsoDateTimeSchema.nullable(),
  persistentStorageGranted: z.boolean().nullable(),
  demoDataLoadedAt: IsoDateTimeSchema.nullable(),
  ...TimestampsShape,
});

// ------------------------------------------------------------------ courses

export const CourseSchema = z.strictObject({
  id: UuidSchema,
  workspaceId: UuidSchema,
  title: NonEmptyTrimmed(LIMITS.courseTitleMax),
  description: z.string().trim().max(LIMITS.courseDescriptionMax),
  /** True only for clearly labelled demonstration data. */
  isSynthetic: z.boolean(),
  ...TimestampsShape,
});

export const DocumentKindSchema = z.enum([
  'exam_scope',
  'lecture',
  'previous_assessment',
  'solutions',
  'supplemental',
  'unknown',
]);

export const DocumentStatusSchema = z.enum(['stored', 'parsing', 'parsed', 'needs_review', 'failed']);

/** Safe display filename: no path separators, control characters or reserved names. */
export const SafeFileNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(LIMITS.fileNameMax)
  .refine((name) => !/[\\/:*?"<>|]/.test(name), 'Filename contains reserved characters')
  .refine((name) => ![...name].some((ch) => ch.charCodeAt(0) < 32), 'Filename contains control characters')
  .refine((name) => name !== '.' && name !== '..', 'Invalid filename');

export const SourceDocumentSchema = z.strictObject({
  id: UuidSchema,
  workspaceId: UuidSchema,
  courseId: UuidSchema,
  title: NonEmptyTrimmed(LIMITS.courseTitleMax),
  fileName: SafeFileNameSchema,
  mimeType: z.string().min(1).max(100),
  sizeBytes: z.number().int().min(0).max(LIMITS.documentMaxBytes),
  /** SHA-256 of the original bytes; unique per course to prevent duplicate imports. */
  contentHash: Sha256HexSchema,
  kind: DocumentKindSchema,
  status: DocumentStatusSchema,
  /** The original bytes live in the blobs table so metadata queries stay cheap. */
  blobId: UuidSchema,
  pageCount: z.number().int().positive().optional(),
  extractionWarnings: z.array(z.string().max(LIMITS.shortTextMax)),
  isSynthetic: z.boolean(),
  ...TimestampsShape,
});

export const DocumentBlobSchema = z.strictObject({
  id: UuidSchema,
  courseId: UuidSchema,
  ownerType: z.enum(['document', 'response']),
  ownerId: UuidSchema,
  mimeType: z.string().min(1).max(100),
  sizeBytes: z.number().int().min(0).max(LIMITS.documentMaxBytes),
  data: z.instanceof(ArrayBuffer),
  createdAt: IsoDateTimeSchema,
});

export const DocumentChunkSchema = z.strictObject({
  id: UuidSchema,
  courseId: UuidSchema,
  documentId: UuidSchema,
  ordinal: z.number().int().min(0),
  text: z.string().min(1).max(LIMITS.longTextMax),
  contentHash: Sha256HexSchema,
  page: z.number().int().positive().optional(),
  slide: z.number().int().positive().optional(),
  heading: z.string().max(LIMITS.shortTextMax).optional(),
  tokenEstimate: z.number().int().min(0),
  createdAt: IsoDateTimeSchema,
});

// -------------------------------------------------------------------- exams

export const ExamSchema = z
  .strictObject({
    id: UuidSchema,
    workspaceId: UuidSchema,
    courseId: UuidSchema,
    title: NonEmptyTrimmed(LIMITS.courseTitleMax),
    scheduledAt: IsoDateTimeSchema,
    timeZone: TimeZoneSchema,
    durationMinutes: z.number().int().positive().max(24 * 60).optional(),
    scopeNotes: z.string().trim().max(LIMITS.courseDescriptionMax),
    /** Planning preference only; never used to predict a grade. */
    targetGrade: z.string().trim().max(50).optional(),
    status: z.enum(['upcoming', 'completed', 'cancelled']),
    ...TimestampsShape,
  });

export const AvailabilityWindowSchema = z
  .strictObject({
    id: UuidSchema,
    courseId: UuidSchema,
    examId: UuidSchema,
    startsAt: IsoDateTimeSchema,
    endsAt: IsoDateTimeSchema,
    intensity: z.enum(['focused', 'light', 'review_only']),
    ...TimestampsShape,
  })
  .refine((window) => Date.parse(window.endsAt) > Date.parse(window.startsAt), {
    message: 'Availability window must end after it starts',
    path: ['endsAt'],
  });

// --------------------------------------------------------- knowledge graph

export const ConceptSchema = z.strictObject({
  id: UuidSchema,
  courseId: UuidSchema,
  title: NonEmptyTrimmed(LIMITS.courseTitleMax),
  canonicalDefinition: z.string().trim().max(LIMITS.courseDescriptionMax),
  learningObjectives: z.array(NonEmptyTrimmed(LIMITS.shortTextMax)).max(30),
  facts: z.array(NonEmptyTrimmed(LIMITS.shortTextMax)).max(50),
  sources: z.array(SourceReferenceSchema),
  scope: ConceptScopeSchema,
  examWeight: z.number().min(0).max(1).optional(),
  priorityReason: z.string().max(LIMITS.shortTextMax),
  estimatedMinutes: z.number().int().positive().max(600),
  assessmentFormats: z.array(AssessmentFormatSchema),
  requiresVisuals: z.boolean(),
  extractionWarnings: z.array(z.string().max(LIMITS.shortTextMax)),
  isSynthetic: z.boolean(),
  ...TimestampsShape,
});

export const ConceptDependencySchema = z
  .strictObject({
    id: UuidSchema,
    courseId: UuidSchema,
    fromConceptId: UuidSchema,
    toConceptId: UuidSchema,
    /** `prerequisite`: fromConcept must be learned before toConcept. */
    relation: z.enum(['prerequisite', 'related', 'contrasts_with']),
    createdAt: IsoDateTimeSchema,
  })
  .refine((edge) => edge.fromConceptId !== edge.toConceptId, {
    message: 'A concept cannot depend on itself',
    path: ['toConceptId'],
  });

// ----------------------------------------------------------------- planning

export const StudyPlanSchema = z
  .strictObject({
    id: UuidSchema,
    courseId: UuidSchema,
    examId: UuidSchema,
    version: z.number().int().positive(),
    status: z.enum(['draft', 'active', 'superseded']),
    allocation: z.strictObject({
      newLearningPercent: PercentSchema,
      reviewPercent: PercentSchema,
      cumulativePracticePercent: PercentSchema,
    }),
    totalAvailableMinutes: z.number().int().min(0),
    coverageWarnings: z.array(z.string().max(LIMITS.shortTextMax)),
    ...TimestampsShape,
  })
  .refine(
    (plan) =>
      plan.allocation.newLearningPercent +
        plan.allocation.reviewPercent +
        plan.allocation.cumulativePracticePercent ===
      100,
    { message: 'Allocation percentages must sum to 100', path: ['allocation'] },
  );

export const StudyBlockSchema = z
  .strictObject({
    id: UuidSchema,
    courseId: UuidSchema,
    planId: UuidSchema,
    startsAt: IsoDateTimeSchema,
    endsAt: IsoDateTimeSchema,
    activity: z.enum(['new_learning', 'review', 'practice', 'mock_exam', 'break']),
    conceptIds: z.array(UuidSchema),
    status: z.enum(['planned', 'in_progress', 'completed', 'missed', 'skipped']),
    plannedMinutes: z.number().int().positive(),
    actualMinutes: z.number().int().min(0).optional(),
    ...TimestampsShape,
  })
  .refine((block) => Date.parse(block.endsAt) > Date.parse(block.startsAt), {
    message: 'Study block must end after it starts',
    path: ['endsAt'],
  });

// ------------------------------------------------------------------ studying

export const StudySessionSchema = z.strictObject({
  id: UuidSchema,
  courseId: UuidSchema,
  conceptId: UuidSchema.optional(),
  blockId: UuidSchema.optional(),
  phase: SessionPhaseSchema,
  questionMode: QuestionModeSchema,
  currentQuestionId: UuidSchema.optional(),
  lastAction: LearningActionSchema.optional(),
  startedAt: IsoDateTimeSchema,
  endedAt: IsoDateTimeSchema.optional(),
  ...TimestampsShape,
});

/** Who produced a piece of generated content, for audit and regression testing. */
export const GenerationProvenanceSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('model'),
    provider: ProviderIdSchema,
    model: z.string().min(1).max(200),
    promptVersion: z.string().min(1).max(50),
    schemaVersion: z.number().int().positive(),
  }),
  z.strictObject({ kind: z.literal('synthetic_fixture'), fixtureId: z.string().min(1).max(100) }),
  z.strictObject({ kind: z.literal('student') }),
]);

export const QuestionSchema = z.strictObject({
  id: UuidSchema,
  courseId: UuidSchema,
  conceptIds: z.array(UuidSchema).min(1),
  format: AssessmentFormatSchema,
  mode: QuestionModeSchema,
  prompt: NonEmptyTrimmed(LIMITS.courseDescriptionMax),
  choices: z.array(z.string().min(1).max(LIMITS.shortTextMax)).max(8).optional(),
  /** Rubric fixed before the student responds (master plan §6 step 5). */
  rubric: GradingRubricSchema,
  modelAnswer: z.string().max(LIMITS.courseDescriptionMax),
  sources: z.array(SourceReferenceSchema),
  difficulty: z.number().int().min(1).max(5),
  answerExposed: z.boolean(),
  generation: GenerationProvenanceSchema,
  ...TimestampsShape,
});

export const ResponseContentSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('text'), text: z.string().min(1).max(LIMITS.longTextMax) }),
  z.strictObject({
    type: z.literal('image'),
    blobId: UuidSchema,
    /** Confirmed transcription; absent until the student confirms it. */
    confirmedTranscription: z.string().max(LIMITS.longTextMax).optional(),
  }),
]);

export const StudentResponseSchema = z.strictObject({
  id: UuidSchema,
  courseId: UuidSchema,
  questionId: UuidSchema,
  sessionId: UuidSchema.optional(),
  content: ResponseContentSchema,
  hintsUsed: z.number().int().min(0),
  /** Unique key (question + revision) that prevents duplicate submissions on retry. */
  idempotencyKey: z.string().min(1).max(200),
  submittedAt: IsoDateTimeSchema,
  ...TimestampsShape,
});

export const EvaluationSchema = z.strictObject({
  id: UuidSchema,
  courseId: UuidSchema,
  conceptId: UuidSchema,
  questionId: UuidSchema,
  responseId: UuidSchema,
  elements: z.array(ElementJudgmentSchema).min(1),
  misconceptions: z.array(MisconceptionSchema),
  /** The grader was unsure; the student may be asked to clarify. */
  uncertain: z.boolean(),
  feedback: z.string().max(LIMITS.courseDescriptionMax),
  suggestedAction: LearningActionSchema,
  /** Computed by `scoreRubric`, never taken from the model. */
  score: ScoreSummarySchema,
  generation: GenerationProvenanceSchema,
  /** Prevents double grading when a request is retried after a refresh. */
  idempotencyKey: z.string().min(1).max(200),
  ...TimestampsShape,
});

// ------------------------------------------------------------------ mastery

export const DimensionStatusSchema = z.enum(['unassessed', 'weak', 'partial', 'strong']);

export const MasteryDimensionSchema = z.strictObject({
  status: DimensionStatusSchema,
  evidenceCount: z.number().int().min(0),
  lastAssessedAt: IsoDateTimeSchema.optional(),
});

export const MasteryRecordSchema = z.strictObject({
  id: UuidSchema,
  courseId: UuidSchema,
  conceptId: UuidSchema,
  state: MasteryStateSchema,
  /** Unknown is not zero: unassessed dimensions are reported separately. */
  dimensions: z.strictObject({
    factualRecall: MasteryDimensionSchema,
    conceptualReasoning: MasteryDimensionSchema,
    terminology: MasteryDimensionSchema,
    application: MasteryDimensionSchema,
    delayedRecall: MasteryDimensionSchema,
    diagram: MasteryDimensionSchema.optional(),
    calculation: MasteryDimensionSchema.optional(),
  }),
  lastEvidenceAt: IsoDateTimeSchema.optional(),
  ...TimestampsShape,
});

export const MasteryEventSchema = z.strictObject({
  id: UuidSchema,
  courseId: UuidSchema,
  conceptId: UuidSchema,
  previousState: MasteryStateSchema,
  newState: MasteryStateSchema,
  evidence: AssessmentEvidenceSchema,
  occurredAt: IsoDateTimeSchema,
});

// --------------------------------------------------------- cards & reviews

export const FlashcardSchema = z.strictObject({
  id: UuidSchema,
  courseId: UuidSchema,
  conceptId: UuidSchema,
  type: z.enum([
    'definition',
    'personalized_application',
    'misconception_correction',
    'academic_transfer',
    'cloze',
    'visual_labeling',
  ]),
  front: NonEmptyTrimmed(LIMITS.courseDescriptionMax),
  back: NonEmptyTrimmed(LIMITS.courseDescriptionMax),
  sources: z.array(SourceReferenceSchema),
  /** Hash of the normalized prompt; unique per course for deduplication. */
  normalizedPromptHash: Sha256HexSchema,
  dueAt: IsoDateTimeSchema,
  intervalIndex: z.number().int().min(0),
  generation: GenerationProvenanceSchema,
  ...TimestampsShape,
});

export const ReviewRecordSchema = z.strictObject({
  id: UuidSchema,
  courseId: UuidSchema,
  conceptId: UuidSchema,
  flashcardId: UuidSchema,
  result: z.enum(['forgot', 'hard', 'good', 'easy']),
  recallType: z.enum(['free_recall', 'recognition']),
  reviewedAt: IsoDateTimeSchema,
  nextDueAt: IsoDateTimeSchema,
});

export const AnalogyPerformanceSchema = z.strictObject({
  id: UuidSchema,
  courseId: UuidSchema,
  conceptId: UuidSchema,
  /** References an interest embedded in the learning profile. */
  interestId: UuidSchema,
  attempts: z.number().int().min(0),
  immediateSuccesses: z.number().int().min(0),
  delayedSuccesses: z.number().int().min(0),
  lastUsedAt: IsoDateTimeSchema.optional(),
  ...TimestampsShape,
});

// ------------------------------------------------------------- operations

export const LocalJobSchema = z.strictObject({
  id: UuidSchema,
  courseId: UuidSchema.optional(),
  operation: z.string().min(1).max(100),
  /** Hash of the job input; together with prompt/schema version forms the cache key. */
  inputHash: Sha256HexSchema,
  status: z.enum(['queued', 'running', 'succeeded', 'failed', 'cancelled']),
  attempts: z.number().int().min(0),
  maxAttempts: z.number().int().min(1).max(5),
  idempotencyKey: z.string().min(1).max(200),
  lastError: ProviderErrorSchema.optional(),
  result: z.unknown().optional(),
  ...TimestampsShape,
});

/** Local token/request accounting. Never contains prompts or student content. */
export const ModelUsageSchema = z.strictObject({
  id: UuidSchema,
  provider: ProviderIdSchema,
  model: z.string().min(1).max(200),
  day: IsoDateSchema,
  operation: z.string().min(1).max(100),
  requests: z.number().int().min(0),
  promptTokens: z.number().int().min(0),
  completionTokens: z.number().int().min(0),
  totalTokens: z.number().int().min(0),
  rateLimitErrors: z.number().int().min(0),
  updatedAt: IsoDateTimeSchema,
});
