import type { z } from 'zod';
import type {
  AiErrorResponseSchema,
  AiOperationSchema,
  AiRequestSchema,
  AiResponseSchema,
  AiSuccessResponseSchema,
  DiagnosticOutputSchema,
  GatewayHealthSchema,
  MockSimulationSchema,
  ProviderCapabilitySchema,
  ProviderErrorCodeSchema,
  ProviderErrorSchema,
  ProviderIdSchema,
  TokenUsageSchema,
} from '../schemas/ai';
import type {
  AnalogyPerformanceSchema,
  ApplicationSettingsSchema,
  AvailabilityWindowSchema,
  ConceptDependencySchema,
  ConceptSchema,
  CourseSchema,
  DocumentBlobSchema,
  DocumentChunkSchema,
  DocumentKindSchema,
  EvaluationSchema,
  ExamSchema,
  FlashcardSchema,
  GenerationProvenanceSchema,
  LearningProfileSchema,
  LocalJobSchema,
  MasteryEventSchema,
  MasteryRecordSchema,
  ModelUsageSchema,
  QuestionSchema,
  ReviewRecordSchema,
  SourceDocumentSchema,
  StudentResponseSchema,
  StudyBlockSchema,
  StudyPlanSchema,
  StudySessionSchema,
  WorkspaceSchema,
} from '../schemas/entities';
import type {
  AssessmentEvidenceSchema,
  ElementJudgmentSchema,
  GradingRubricSchema,
  InterestSchema,
  LearningObjectiveSchema,
  MisconceptionSchema,
  RubricElementSchema,
  ScoreSummarySchema,
  SourceReferenceSchema,
} from '../schemas/learning';
import type {
  ASSESSMENT_FORMATS,
  LEARNING_ACTIONS,
  MASTERY_STATES,
  QUESTION_MODES,
  SESSION_PHASES,
} from '../constants';

export type MasteryState = (typeof MASTERY_STATES)[number];
export type LearningAction = (typeof LEARNING_ACTIONS)[number];
export type AssessmentFormat = (typeof ASSESSMENT_FORMATS)[number];
export type QuestionMode = (typeof QUESTION_MODES)[number];
export type SessionPhase = (typeof SESSION_PHASES)[number];

// Learning vocabulary
export type SourceReference = z.infer<typeof SourceReferenceSchema>;
export type LearningObjective = z.infer<typeof LearningObjectiveSchema>;
export type StudentInterest = z.infer<typeof InterestSchema>;
export type Misconception = z.infer<typeof MisconceptionSchema>;
export type RubricElement = z.infer<typeof RubricElementSchema>;
export type GradingRubric = z.infer<typeof GradingRubricSchema>;
export type ElementJudgment = z.infer<typeof ElementJudgmentSchema>;
export type ScoreSummary = z.infer<typeof ScoreSummarySchema>;
export type AssessmentEvidence = z.infer<typeof AssessmentEvidenceSchema>;

// Persisted records
export type Workspace = z.infer<typeof WorkspaceSchema>;
export type LearningProfile = z.infer<typeof LearningProfileSchema>;
export type ApplicationSettings = z.infer<typeof ApplicationSettingsSchema>;
export type Course = z.infer<typeof CourseSchema>;
export type DocumentKind = z.infer<typeof DocumentKindSchema>;
export type SourceDocument = z.infer<typeof SourceDocumentSchema>;
export type DocumentBlob = z.infer<typeof DocumentBlobSchema>;
export type DocumentChunk = z.infer<typeof DocumentChunkSchema>;
export type Exam = z.infer<typeof ExamSchema>;
export type AvailabilityWindow = z.infer<typeof AvailabilityWindowSchema>;
export type Concept = z.infer<typeof ConceptSchema>;
export type ConceptDependency = z.infer<typeof ConceptDependencySchema>;
export type StudyPlan = z.infer<typeof StudyPlanSchema>;
export type StudyBlock = z.infer<typeof StudyBlockSchema>;
export type StudySession = z.infer<typeof StudySessionSchema>;
export type GenerationProvenance = z.infer<typeof GenerationProvenanceSchema>;
export type Question = z.infer<typeof QuestionSchema>;
export type StudentResponse = z.infer<typeof StudentResponseSchema>;
export type Evaluation = z.infer<typeof EvaluationSchema>;
export type MasteryRecord = z.infer<typeof MasteryRecordSchema>;
export type MasteryEvent = z.infer<typeof MasteryEventSchema>;
export type Flashcard = z.infer<typeof FlashcardSchema>;
export type ReviewRecord = z.infer<typeof ReviewRecordSchema>;
export type AnalogyPerformance = z.infer<typeof AnalogyPerformanceSchema>;
export type LocalJob = z.infer<typeof LocalJobSchema>;
export type ModelUsage = z.infer<typeof ModelUsageSchema>;

// AI contract
export type ProviderId = z.infer<typeof ProviderIdSchema>;
export type AiOperation = z.infer<typeof AiOperationSchema>;
export type ProviderErrorCode = z.infer<typeof ProviderErrorCodeSchema>;
export type ProviderError = z.infer<typeof ProviderErrorSchema>;
export type ProviderCapability = z.infer<typeof ProviderCapabilitySchema>;
export type TokenUsage = z.infer<typeof TokenUsageSchema>;
export type MockSimulation = z.infer<typeof MockSimulationSchema>;
export type DiagnosticOutput = z.infer<typeof DiagnosticOutputSchema>;
export type AiRequest = z.infer<typeof AiRequestSchema>;
export type AiSuccessResponse = z.infer<typeof AiSuccessResponseSchema>;
export type AiErrorResponse = z.infer<typeof AiErrorResponseSchema>;
export type AiResponse = z.infer<typeof AiResponseSchema>;
export type GatewayHealth = z.infer<typeof GatewayHealthSchema>;

export type * from './provider';
export type * from './orchestrator';
