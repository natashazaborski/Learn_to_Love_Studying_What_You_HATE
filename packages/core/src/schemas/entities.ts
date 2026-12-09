/**
 * Persisted record schemas (master plan §10.1). Every record that the browser
 * writes to IndexedDB is validated against one of these before the write.
 *
 * Ownership model (enforced by repository logic, not by IndexedDB):
 *   Workspace ─┬─ LearningProfile (1:1, interests embedded) ── ProfileDraft (pending AI normalizations)
 *              ├─ ApplicationSettings (1:1)
 *              └─ Course ─┬─ SourceDocument ── DocumentBlob, DocumentChunk
 *                         ├─ Exam ── AvailabilityWindow, StudyPlan ── StudyBlock
 *                         ├─ ConceptCandidate (raw validated extraction) → Concept
 *                         ├─ Concept ── ConceptDependency, MasteryRecord, MasteryEvent, PersonalizationMapping
 *                         ├─ ConceptMergeSuggestion, ExamObjective, SearchIndex
 *                         ├─ StudySession, Question ── StudentResponse ── Evaluation
 *                         ├─ Flashcard ── ReviewRecord
 *                         └─ AnalogyPerformance
 * Every course-owned record carries `courseId` so deletion can cascade
 * atomically. LocalJob, ModelUsage and AiCacheEntry are workspace-level.
 */
import { z } from 'zod';
import {
  CHUNK_CONTENT_KINDS,
  CHUNK_COVERAGE_STATES,
  DOCUMENT_FORMATS,
  DOCUMENT_KINDS,
  DOCUMENT_STATUSES,
  EXAM_FORMATS,
  JOB_STATUSES,
  JOB_TYPES,
  LIMITS,
  PIPELINE_STAGES,
  RELATION_TYPES,
} from '../constants';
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
  ElementJudgmentSchema,
  ExamRelevanceSchema,
  GradingRubricSchema,
  InterestSchema,
  MisconceptionSchema,
  ProfileItemSchema,
  ProfileProjectSchema,
  ScoreSummarySchema,
  SourceReferenceSchema,
  StructuralThemeSchema,
} from './learning';
import { ProviderIdSchema, TokenUsageSchema } from './ai';

const PercentSchema = z.number().min(0).max(100);

/** Who produced a piece of generated content, for audit and regression testing. */
export const GenerationProvenanceSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('model'),
    provider: ProviderIdSchema,
    model: z.string().min(1).max(200),
    promptVersion: z.string().min(1).max(100),
    schemaVersion: z.number().int().positive(),
    /** True when the result came from the local cache rather than a fresh request. */
    cached: z.boolean().optional(),
  }),
  z.strictObject({ kind: z.literal('synthetic_fixture'), fixtureId: z.string().min(1).max(100) }),
  z.strictObject({ kind: z.literal('deterministic'), method: z.string().min(1).max(100) }),
  z.strictObject({ kind: z.literal('student') }),
]);

// ---------------------------------------------------------------- workspace

export const WorkspaceSchema = z.strictObject({
  id: UuidSchema,
  /** Data schema version the workspace was last written with. */
  schemaVersion: z.number().int().positive(),
  ...TimestampsShape,
});

export const ProfileSourceSchema = z.enum(['manual', 'imported', 'interview', 'synthetic']);

/** Fields shared by an approved profile and an AI-proposed draft. */
const ProfileContentShape = {
  /** Compact summary suitable for model calls (never the full raw profile). */
  summary: z.string().trim().max(1_000),
  interests: z.array(InterestSchema).max(LIMITS.interestsMax),
  goals: z.array(ProfileItemSchema).max(30),
  existingKnowledge: z.array(ProfileItemSchema).max(30),
  projects: z.array(ProfileProjectSchema).max(30),
  explanationPreferences: z.array(ProfileItemSchema).max(30),
  strugglesWith: z.array(ProfileItemSchema).max(30),
  /** Topics the student never wants used for personalization. */
  personalizationExclusions: z.array(NonEmptyTrimmed(LIMITS.shortTextMax)).max(30),
  uncertainties: z.array(NonEmptyTrimmed(LIMITS.shortTextMax)).max(30),
};

export const ProfileContentSchema = z.strictObject(ProfileContentShape);

/** The approved learning profile. Only approved content is ever stored here. */
export const LearningProfileSchema = z.strictObject({
  id: UuidSchema,
  workspaceId: UuidSchema,
  /** Incremented on every approved change; personalization mappings record the version they used. */
  version: z.number().int().positive(),
  approvalStatus: z.literal('approved'),
  approvedAt: IsoDateTimeSchema,
  ...ProfileContentShape,
  /** Students can switch personalization off entirely. */
  personalizationEnabled: z.boolean(),
  source: ProfileSourceSchema,
  /** Raw approved Markdown, kept locally only. Untrusted data. */
  rawProfileMarkdown: z.string().max(LIMITS.longTextMax * 3).optional(),
  ...TimestampsShape,
});

export const InterviewAnswerSchema = z.strictObject({
  questionId: z.string().min(1).max(40),
  question: z.string().min(1).max(300),
  answer: z.string().trim().max(1_500),
});

/**
 * A proposed profile awaiting the student's review. AI output lands here
 * first and only becomes the LearningProfile after explicit approval.
 */
export const ProfileDraftSchema = z.strictObject({
  id: UuidSchema,
  workspaceId: UuidSchema,
  source: ProfileSourceSchema,
  status: z.enum(['editing', 'normalizing', 'ready_for_review', 'approved', 'discarded', 'failed']),
  /** The text the student approved for sending (after their edits). */
  approvedInputMarkdown: z.string().max(LIMITS.longTextMax * 3).optional(),
  interviewAnswers: z.array(InterviewAnswerSchema).max(20).optional(),
  proposal: ProfileContentSchema.optional(),
  generation: GenerationProvenanceSchema.optional(),
  /** Profile version this draft was based on, to detect concurrent changes. */
  baseProfileVersion: z.number().int().min(0),
  error: z.string().max(LIMITS.shortTextMax).optional(),
  ...TimestampsShape,
});

export const AiBudgetSchema = z.strictObject({
  /** Local daily token budget across all models. Separate from provider limits. */
  dailyTokenBudget: z.number().int().min(1_000).max(10_000_000),
  maxRequestsPerMinute: z.number().int().min(1).max(120),
  maxConcurrentRequests: z.number().int().min(1).max(4),
});

export const DEFAULT_AI_BUDGET = { dailyTokenBudget: 150_000, maxRequestsPerMinute: 20, maxConcurrentRequests: 1 } as const;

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
  aiBudget: AiBudgetSchema,
  ...TimestampsShape,
});

// ------------------------------------------------------------------ courses

export const CourseSchema = z.strictObject({
  id: UuidSchema,
  workspaceId: UuidSchema,
  title: NonEmptyTrimmed(LIMITS.courseTitleMax),
  courseCode: z.string().trim().max(40).optional(),
  description: z.string().trim().max(LIMITS.courseDescriptionMax),
  instructor: z.string().trim().max(LIMITS.courseTitleMax).optional(),
  /** Self-reported confidence 1–5. Never used to predict a grade. */
  selfConfidence: z.number().int().min(1).max(5).nullable(),
  /** True only for clearly labelled demonstration data. */
  isSynthetic: z.boolean(),
  ...TimestampsShape,
});

export const DocumentKindSchema = z.enum(DOCUMENT_KINDS);
export const DocumentStatusSchema = z.enum(DOCUMENT_STATUSES);
export const DocumentFormatSchema = z.enum(DOCUMENT_FORMATS);

/** Safe display filename: no path separators, control characters or reserved names. */
export const SafeFileNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(LIMITS.fileNameMax)
  .refine((name) => !/[\\/:*?"<>|]/.test(name), 'Filename contains reserved characters')
  .refine((name) => ![...name].some((ch) => ch.charCodeAt(0) < 32), 'Filename contains control characters')
  .refine((name) => name !== '.' && name !== '..', 'Invalid filename');

export const VisualRegionSchema = z.strictObject({
  page: z.number().int().positive().optional(),
  slide: z.number().int().positive().optional(),
  reason: z.string().max(LIMITS.shortTextMax),
});

export const SourceDocumentSchema = z.strictObject({
  id: UuidSchema,
  workspaceId: UuidSchema,
  courseId: UuidSchema,
  title: NonEmptyTrimmed(LIMITS.courseTitleMax),
  fileName: SafeFileNameSchema,
  mimeType: z.string().min(1).max(100),
  format: DocumentFormatSchema,
  sizeBytes: z.number().int().min(0).max(LIMITS.documentMaxBytes),
  /** SHA-256 of the original bytes; unique per course to prevent duplicate imports. */
  contentHash: Sha256HexSchema,
  kind: DocumentKindSchema,
  classification: z.strictObject({
    source: z.enum(['heuristic', 'ai', 'student', 'default']),
    confidence: z.enum(['high', 'medium', 'low']),
    reason: z.string().max(LIMITS.shortTextMax),
  }),
  status: DocumentStatusSchema,
  /** The original bytes live in the blobs table so metadata queries stay cheap. */
  blobId: UuidSchema,
  pageCount: z.number().int().positive().optional(),
  slideCount: z.number().int().positive().optional(),
  /** Some content (images, diagrams, scanned pages) needs visual extraction (Phase 04). */
  requiresVisualExtraction: z.boolean(),
  visualRegions: z.array(VisualRegionSchema).max(1_000),
  extractionWarnings: z.array(z.string().max(LIMITS.shortTextMax)).max(500),
  /** The student excluded this document from the study scope. */
  excludedFromScope: z.boolean(),
  parserVersion: z.string().max(20).optional(),
  chunkingVersion: z.string().max(20).optional(),
  errorMessage: z.string().max(LIMITS.shortTextMax).optional(),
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

export const ChunkCoverageSchema = z.enum(CHUNK_COVERAGE_STATES);
export const ChunkContentKindSchema = z.enum(CHUNK_CONTENT_KINDS);

export const DocumentChunkSchema = z.strictObject({
  id: UuidSchema,
  courseId: UuidSchema,
  documentId: UuidSchema,
  ordinal: z.number().int().min(0),
  text: z.string().min(1).max(LIMITS.longTextMax),
  contentHash: Sha256HexSchema,
  page: z.number().int().positive().optional(),
  pageEnd: z.number().int().positive().optional(),
  slide: z.number().int().positive().optional(),
  slideEnd: z.number().int().positive().optional(),
  heading: z.string().max(LIMITS.shortTextMax).optional(),
  headingPath: z.array(z.string().max(LIMITS.shortTextMax)).max(10),
  /** Where pages/slides begin inside this chunk's text, for exact citation of a quote. */
  locationMarks: z
    .array(z.strictObject({ offset: z.number().int().min(0), page: z.number().int().positive().optional(), slide: z.number().int().positive().optional() }))
    .max(500)
    .optional(),
  /** Character offsets into the document's normalized extracted text. */
  startOffset: z.number().int().min(0).optional(),
  endOffset: z.number().int().min(0).optional(),
  tokenEstimate: z.number().int().min(0),
  contentKind: ChunkContentKindSchema,
  status: z.enum(['pending', 'extracted', 'failed', 'skipped']),
  coverage: ChunkCoverageSchema,
  coverageNote: z.string().max(LIMITS.shortTextMax).optional(),
  /** Concepts this chunk contributed to (multi-entry index). */
  conceptIds: z.array(UuidSchema).max(200),
  duplicateOfChunkId: UuidSchema.optional(),
  warnings: z.array(z.string().max(LIMITS.shortTextMax)).max(50),
  parserVersion: z.string().max(20),
  chunkingVersion: z.string().max(20),
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
});

// -------------------------------------------------------------------- exams

export const ExamFormatSchema = z.enum(EXAM_FORMATS);

export const ExamSchema = z.strictObject({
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
  formats: z.array(ExamFormatSchema).max(EXAM_FORMATS.length),
  /** Share of the final course grade, if the student knows it. */
  weightPercent: PercentSchema.optional(),
  status: z.enum(['upcoming', 'completed', 'cancelled']),
  ...TimestampsShape,
});

const HhMmSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Expected HH:MM');
const minutesOf = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** Study availability: either a weekly recurring window or a specific one-off slot. */
export const AvailabilityWindowSchema = z.discriminatedUnion('kind', [
  z
    .strictObject({
      kind: z.literal('recurring'),
      id: UuidSchema,
      courseId: UuidSchema,
      examId: UuidSchema,
      /** 0 = Sunday … 6 = Saturday, in the exam's timezone. */
      dayOfWeek: z.number().int().min(0).max(6),
      startTime: HhMmSchema,
      endTime: HhMmSchema,
      intensity: z.enum(['focused', 'light', 'review_only']),
      ...TimestampsShape,
    })
    .refine((w) => minutesOf(w.endTime) > minutesOf(w.startTime), {
      message: 'Availability window must end after it starts',
      path: ['endTime'],
    }),
  z
    .strictObject({
      kind: z.literal('one_off'),
      id: UuidSchema,
      courseId: UuidSchema,
      examId: UuidSchema,
      startsAt: IsoDateTimeSchema,
      endsAt: IsoDateTimeSchema,
      intensity: z.enum(['focused', 'light', 'review_only']),
      ...TimestampsShape,
    })
    .refine((w) => Date.parse(w.endsAt) > Date.parse(w.startsAt), {
      message: 'Availability window must end after it starts',
      path: ['endsAt'],
    }),
]);

// --------------------------------------------------------- knowledge graph

export const ConceptReviewStatusSchema = z.enum(['unreviewed', 'approved', 'edited', 'rejected']);

export const SourceConflictSchema = z.strictObject({
  description: z.string().min(1).max(LIMITS.shortTextMax),
  chunkIds: z.array(UuidSchema).max(10),
});

export const ConceptSchema = z.strictObject({
  id: UuidSchema,
  courseId: UuidSchema,
  title: NonEmptyTrimmed(LIMITS.courseTitleMax),
  /** Deterministic normalization of the title, used for duplicate detection. */
  normalizedTitle: z.string().min(1).max(LIMITS.courseTitleMax),
  aliases: z.array(z.string().max(LIMITS.courseTitleMax)).max(20),
  topic: z.string().trim().max(120),
  canonicalDefinition: z.string().trim().max(LIMITS.courseDescriptionMax),
  plainSummary: z.string().trim().max(LIMITS.courseDescriptionMax),
  learningObjectives: z.array(NonEmptyTrimmed(LIMITS.shortTextMax)).max(30),
  facts: z.array(NonEmptyTrimmed(LIMITS.shortTextMax)).max(50),
  keyTerms: z.array(NonEmptyTrimmed(120)).max(30),
  formulas: z.array(NonEmptyTrimmed(LIMITS.shortTextMax)).max(20),
  examples: z.array(NonEmptyTrimmed(LIMITS.shortTextMax)).max(20),
  sources: z.array(SourceReferenceSchema).max(100),
  prerequisiteCandidates: z.array(z.string().max(LIMITS.courseTitleMax)).max(30),
  relatedCandidates: z.array(z.string().max(LIMITS.courseTitleMax)).max(30),
  examRelevance: ExamRelevanceSchema,
  examRelevanceEvidence: z.array(z.string().max(LIMITS.shortTextMax)).max(20),
  /** A student override of exam relevance always wins over derived values. */
  examRelevanceOverride: ExamRelevanceSchema.optional(),
  examWeight: z.number().min(0).max(1).optional(),
  priorityReason: z.string().max(LIMITS.shortTextMax),
  /** Provisional estimates, 1 (simple) to 5 (complex). */
  complexity: z.number().int().min(1).max(5),
  estimatedMinutes: z.number().int().positive().max(600),
  assessmentFormats: z.array(AssessmentFormatSchema).max(9),
  requiresVisuals: z.boolean(),
  mechanismTags: z.array(StructuralThemeSchema).max(8),
  extractionWarnings: z.array(z.string().max(LIMITS.shortTextMax)).max(50),
  conflicts: z.array(SourceConflictSchema).max(20),
  reviewStatus: ConceptReviewStatusSchema,
  origin: z.enum(['extracted', 'student', 'synthetic']),
  /** Fields the student edited; reprocessing never overwrites them. */
  studentEditedFields: z.array(z.string().max(60)).max(30),
  mergedFromIds: z.array(UuidSchema).max(50),
  isSynthetic: z.boolean(),
  ...TimestampsShape,
});

export const RelationTypeSchema = z.enum(RELATION_TYPES);

export const ConceptDependencySchema = z
  .strictObject({
    id: UuidSchema,
    courseId: UuidSchema,
    fromConceptId: UuidSchema,
    toConceptId: UuidSchema,
    /** `prerequisite`: fromConcept must be learned before toConcept. */
    relation: RelationTypeSchema,
    origin: z.enum(['ai', 'extraction', 'student', 'synthetic']),
    /** Active edges are used; `rejected` were removed by the student; `cycle_blocked` would create a prerequisite cycle. */
    status: z.enum(['active', 'rejected', 'cycle_blocked']),
    evidence: z.string().max(LIMITS.shortTextMax),
    confidence: z.enum(['high', 'medium', 'low']),
    createdAt: IsoDateTimeSchema,
    updatedAt: IsoDateTimeSchema,
  })
  .refine((edge) => edge.fromConceptId !== edge.toConceptId, {
    message: 'A concept cannot relate to itself',
    path: ['toConceptId'],
  });

/** A validated concept extracted from specific chunks, before consolidation. */
export const ConceptCandidateSchema = z.strictObject({
  id: UuidSchema,
  courseId: UuidSchema,
  documentId: UuidSchema,
  chunkIds: z.array(UuidSchema).min(1).max(5),
  /** Concept this candidate was consolidated into, once known. */
  conceptId: UuidSchema.nullable(),
  title: NonEmptyTrimmed(LIMITS.courseTitleMax),
  normalizedTitle: z.string().min(1).max(LIMITS.courseTitleMax),
  definition: z.string().max(LIMITS.courseDescriptionMax),
  plainSummary: z.string().max(LIMITS.courseDescriptionMax),
  learningObjectives: z.array(z.string().max(LIMITS.shortTextMax)).min(1).max(12),
  keyFacts: z.array(z.string().max(LIMITS.shortTextMax)).max(20),
  keyTerms: z.array(z.string().max(120)).max(20),
  formulas: z.array(z.string().max(LIMITS.shortTextMax)).max(10),
  examples: z.array(z.string().max(LIMITS.shortTextMax)).max(10),
  prerequisiteTitles: z.array(z.string().max(LIMITS.courseTitleMax)).max(15),
  relatedTitles: z.array(z.string().max(LIMITS.courseTitleMax)).max(15),
  assessmentFormats: z.array(AssessmentFormatSchema).max(9),
  complexity: z.number().int().min(1).max(5),
  estimatedMinutes: z.number().int().min(1).max(600),
  requiresDiagram: z.boolean(),
  mechanismTags: z.array(StructuralThemeSchema).max(8),
  topic: z.string().max(120),
  sources: z.array(SourceReferenceSchema).min(1).max(5),
  evidenceQuote: z.string().max(LIMITS.shortTextMax),
  uncertainties: z.array(z.string().max(LIMITS.shortTextMax)).max(10),
  generation: GenerationProvenanceSchema,
  createdAt: IsoDateTimeSchema,
});

export const ConceptMergeSuggestionSchema = z.strictObject({
  id: UuidSchema,
  courseId: UuidSchema,
  conceptIdA: UuidSchema,
  conceptIdB: UuidSchema,
  /** Sorted pair key; unique per course so suggestions are not duplicated. */
  pairKey: z.string().min(1).max(100),
  /** `distinct` decisions are kept (as dismissed) so the same pair is not sent to the model again. */
  decision: z.enum(['same_concept', 'uncertain', 'distinct']),
  reason: z.string().max(LIMITS.shortTextMax),
  status: z.enum(['pending', 'accepted', 'dismissed']),
  generation: GenerationProvenanceSchema,
  ...TimestampsShape,
});

/** An objective taken from an exam outline, with the exact quoted evidence. */
export const ExamObjectiveSchema = z.strictObject({
  id: UuidSchema,
  courseId: UuidSchema,
  documentId: UuidSchema,
  chunkId: UuidSchema,
  statement: NonEmptyTrimmed(LIMITS.shortTextMax * 2),
  /** Verbatim text from the outline chunk. */
  evidenceQuote: z.string().max(LIMITS.shortTextMax * 2),
  relevance: z.enum(['explicitly_examinable', 'explicitly_excluded']),
  conceptIds: z.array(UuidSchema).max(50),
  generation: GenerationProvenanceSchema,
  createdAt: IsoDateTimeSchema,
});

export const AnalogyCorrespondenceSchema = z.strictObject({
  familiar: z.string().min(1).max(300),
  academic: z.string().min(1).max(300),
});

export const TeachingContextSchema = z.strictObject({
  interestIds: z.array(UuidSchema).min(1).max(3),
  teachingContext: z.string().min(1).max(1_500),
  academicMechanism: z.string().min(1).max(600),
  correspondences: z.array(AnalogyCorrespondenceSchema).min(1).max(6),
  limitations: z.array(z.string().min(1).max(LIMITS.shortTextMax)).min(1).max(6),
  requiredDistinction: z.string().max(600),
  accuracyCheck: z.string().max(LIMITS.shortTextMax),
});

/** A cached, validated connection between a concept and approved interests (Phase 02 §17). */
export const PersonalizationMappingSchema = z.strictObject({
  id: UuidSchema,
  courseId: UuidSchema,
  conceptId: UuidSchema,
  interestIds: z.array(UuidSchema).max(5),
  /** Profile version and concept fingerprint used; a mismatch marks the mapping stale. */
  profileVersion: z.number().int().positive(),
  conceptFingerprint: Sha256HexSchema,
  recommendation: z.enum(['personalize', 'conventional']),
  recommendationReason: z.string().max(LIMITS.shortTextMax),
  contexts: z.array(TeachingContextSchema).max(3),
  conventionalExplanation: z.string().max(LIMITS.courseDescriptionMax),
  sources: z.array(SourceReferenceSchema).max(5),
  generation: GenerationProvenanceSchema,
  reviewStatus: z.enum(['unreviewed', 'approved', 'rejected']),
  ...TimestampsShape,
});

/** Serialized local search index for one course. */
export const SearchIndexSchema = z.strictObject({
  courseId: UuidSchema,
  version: z.string().max(20),
  /** Hash of the indexed chunk ids and content hashes; a mismatch triggers a rebuild. */
  fingerprint: Sha256HexSchema,
  serialized: z.string(),
  chunkCount: z.number().int().min(0),
  updatedAt: IsoDateTimeSchema,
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

export const JobTypeSchema = z.enum(JOB_TYPES);
export const JobStatusSchema = z.enum(JOB_STATUSES);
export const PipelineStageSchema = z.enum(PIPELINE_STAGES);

/** Errors stored on jobs: provider errors or local processing failures. */
export const JobErrorSchema = z.strictObject({
  code: z.string().min(1).max(60),
  message: z.string().min(1).max(LIMITS.shortTextMax),
  retryable: z.boolean(),
});

/** A persistent, resumable unit of local work (Phase 02 §20). */
export const LocalJobSchema = z.strictObject({
  id: UuidSchema,
  type: JobTypeSchema,
  courseId: UuidSchema.optional(),
  documentId: UuidSchema.optional(),
  stage: PipelineStageSchema,
  status: JobStatusSchema,
  progress: z.strictObject({ completed: z.number().int().min(0), total: z.number().int().min(0) }),
  attempts: z.number().int().min(0),
  maxAttempts: z.number().int().min(1).max(10),
  /** Do not run before this time (rate limits, backoff). */
  notBefore: IsoDateTimeSchema.optional(),
  waitingReason: z.string().max(LIMITS.shortTextMax).optional(),
  lastError: JobErrorSchema.optional(),
  cancelRequested: z.boolean(),
  /** Processing lease preventing two tabs from running the same job. */
  leaseOwner: z.string().max(100).optional(),
  leaseExpiresAt: IsoDateTimeSchema.optional(),
  /** Unique; prevents duplicate jobs for the same work. */
  idempotencyKey: z.string().min(1).max(200),
  ...TimestampsShape,
});

/** Local token/request accounting per provider, model, day and operation. Never contains content. */
export const ModelUsageSchema = z.strictObject({
  id: UuidSchema,
  provider: ProviderIdSchema,
  model: z.string().min(1).max(200),
  day: IsoDateSchema,
  operation: z.string().min(1).max(100),
  requests: z.number().int().min(0),
  failedRequests: z.number().int().min(0),
  rateLimitErrors: z.number().int().min(0),
  cachedResults: z.number().int().min(0),
  repairs: z.number().int().min(0),
  promptTokens: z.number().int().min(0),
  completionTokens: z.number().int().min(0),
  totalTokens: z.number().int().min(0),
  totalDurationMs: z.number().min(0),
  updatedAt: IsoDateTimeSchema,
});

/** Cached validated AI output keyed by a hash of every relevant input. */
export const AiCacheEntrySchema = z.strictObject({
  key: Sha256HexSchema,
  operation: z.string().min(1).max(100),
  provider: ProviderIdSchema,
  model: z.string().min(1).max(200),
  promptVersion: z.string().min(1).max(100),
  output: z.unknown(),
  usage: TokenUsageSchema.optional(),
  createdAt: IsoDateTimeSchema,
});
