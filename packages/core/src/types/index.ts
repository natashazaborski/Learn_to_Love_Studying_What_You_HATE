import type { z } from 'zod';
import type * as ai from '../schemas/ai';
import type * as e from '../schemas/entities';
import type * as l from '../schemas/learning';
import type * as ops from '../schemas/operations';
import type {
  AI_OPERATIONS,
  ASSESSMENT_FORMATS,
  CHUNK_COVERAGE_STATES,
  DOCUMENT_FORMATS,
  DOCUMENT_KINDS,
  DOCUMENT_STATUSES,
  EXAM_FORMATS,
  EXAM_RELEVANCE_LEVELS,
  JOB_TYPES,
  LEARNING_ACTIONS,
  MASTERY_STATES,
  PIPELINE_STAGES,
  QUESTION_MODES,
  RELATION_TYPES,
  SESSION_PHASES,
  STRUCTURAL_THEMES,
} from '../constants';

export type MasteryState = (typeof MASTERY_STATES)[number];
export type LearningAction = (typeof LEARNING_ACTIONS)[number];
export type AssessmentFormat = (typeof ASSESSMENT_FORMATS)[number];
export type QuestionMode = (typeof QUESTION_MODES)[number];
export type SessionPhase = (typeof SESSION_PHASES)[number];
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];
export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number];
export type DocumentFormat = (typeof DOCUMENT_FORMATS)[number];
export type PipelineStage = (typeof PIPELINE_STAGES)[number];
export type JobType = (typeof JOB_TYPES)[number];
export type ExamRelevance = (typeof EXAM_RELEVANCE_LEVELS)[number];
export type ExamFormat = (typeof EXAM_FORMATS)[number];
export type RelationType = (typeof RELATION_TYPES)[number];
export type ChunkCoverage = (typeof CHUNK_COVERAGE_STATES)[number];
export type StructuralTheme = (typeof STRUCTURAL_THEMES)[number];
export type AiOperation = (typeof AI_OPERATIONS)[number];

// Learning vocabulary
export type SourceReference = z.infer<typeof l.SourceReferenceSchema>;
export type LearningObjective = z.infer<typeof l.LearningObjectiveSchema>;
export type StudentInterest = z.infer<typeof l.InterestSchema>;
export type Interest = StudentInterest;
export type ProfileItem = z.infer<typeof l.ProfileItemSchema>;
export type ProfileProject = z.infer<typeof l.ProfileProjectSchema>;
export type Misconception = z.infer<typeof l.MisconceptionSchema>;
export type RubricElement = z.infer<typeof l.RubricElementSchema>;
export type GradingRubric = z.infer<typeof l.GradingRubricSchema>;
export type ElementJudgment = z.infer<typeof l.ElementJudgmentSchema>;
export type ScoreSummary = z.infer<typeof l.ScoreSummarySchema>;
export type AssessmentEvidence = z.infer<typeof l.AssessmentEvidenceSchema>;

// Persisted records
export type Workspace = z.infer<typeof e.WorkspaceSchema>;
export type LearningProfile = z.infer<typeof e.LearningProfileSchema>;
export type ProfileContent = z.infer<typeof e.ProfileContentSchema>;
export type ProfileDraft = z.infer<typeof e.ProfileDraftSchema>;
export type InterviewAnswer = z.infer<typeof e.InterviewAnswerSchema>;
export type ApplicationSettings = z.infer<typeof e.ApplicationSettingsSchema>;
export type AiBudget = z.infer<typeof e.AiBudgetSchema>;
export type Course = z.infer<typeof e.CourseSchema>;
export type SourceDocument = z.infer<typeof e.SourceDocumentSchema>;
export type DocumentBlob = z.infer<typeof e.DocumentBlobSchema>;
export type DocumentChunk = z.infer<typeof e.DocumentChunkSchema>;
export type Exam = z.infer<typeof e.ExamSchema>;
export type AvailabilityWindow = z.infer<typeof e.AvailabilityWindowSchema>;
export type Concept = z.infer<typeof e.ConceptSchema>;
export type ConceptDependency = z.infer<typeof e.ConceptDependencySchema>;
export type ConceptCandidate = z.infer<typeof e.ConceptCandidateSchema>;
export type ConceptMergeSuggestion = z.infer<typeof e.ConceptMergeSuggestionSchema>;
export type ExamObjective = z.infer<typeof e.ExamObjectiveSchema>;
export type TeachingContext = z.infer<typeof e.TeachingContextSchema>;
export type PersonalizationMapping = z.infer<typeof e.PersonalizationMappingSchema>;
export type SearchIndexRecord = z.infer<typeof e.SearchIndexSchema>;
export type StudyPlan = z.infer<typeof e.StudyPlanSchema>;
export type StudyBlock = z.infer<typeof e.StudyBlockSchema>;
export type StudySession = z.infer<typeof e.StudySessionSchema>;
export type GenerationProvenance = z.infer<typeof e.GenerationProvenanceSchema>;
export type Question = z.infer<typeof e.QuestionSchema>;
export type StudentResponse = z.infer<typeof e.StudentResponseSchema>;
export type Evaluation = z.infer<typeof e.EvaluationSchema>;
export type MasteryRecord = z.infer<typeof e.MasteryRecordSchema>;
export type MasteryEvent = z.infer<typeof e.MasteryEventSchema>;
export type Flashcard = z.infer<typeof e.FlashcardSchema>;
export type ReviewRecord = z.infer<typeof e.ReviewRecordSchema>;
export type AnalogyPerformance = z.infer<typeof e.AnalogyPerformanceSchema>;
export type LocalJob = z.infer<typeof e.LocalJobSchema>;
export type JobError = z.infer<typeof e.JobErrorSchema>;
export type ModelUsage = z.infer<typeof e.ModelUsageSchema>;
export type AiCacheEntry = z.infer<typeof e.AiCacheEntrySchema>;

// AI contract
export type ProviderId = z.infer<typeof ai.ProviderIdSchema>;
export type ProviderErrorCode = z.infer<typeof ai.ProviderErrorCodeSchema>;
export type ProviderError = z.infer<typeof ai.ProviderErrorSchema>;
export type ProviderCapability = z.infer<typeof ai.ProviderCapabilitySchema>;
export type TokenUsage = z.infer<typeof ai.TokenUsageSchema>;
export type RateLimitSnapshot = z.infer<typeof ai.RateLimitSnapshotSchema>;
export type MockSimulation = z.infer<typeof ai.MockSimulationSchema>;
export type DiagnosticOutput = z.infer<typeof ai.DiagnosticOutputSchema>;
export type AiRequest = z.infer<typeof ops.AiRequestSchema>;
export type AiResponseMeta = z.infer<typeof ai.AiResponseMetaSchema>;
export type AiSuccessResponse = z.infer<typeof ai.AiSuccessResponseSchema>;
export type AiErrorResponse = z.infer<typeof ai.AiErrorResponseSchema>;
export type AiResponse = z.infer<typeof ai.AiResponseSchema>;
export type GatewayHealth = z.infer<typeof ai.GatewayHealthSchema>;
export type { OperationInput, OperationOutput, AiOperationContracts } from '../schemas/operations';

export type * from './provider';
export type * from './orchestrator';
