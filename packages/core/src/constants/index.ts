/**
 * Canonical vocabularies shared by the browser app and the gateway.
 * Changing any of these is a contract change: bump DATA_SCHEMA_VERSION or
 * AI_CONTRACT_VERSION as appropriate.
 */

export const APP_VERSION = '0.2.0';

/** Version of the persisted record shapes (mirrors the latest Dexie schema version). */
export const DATA_SCHEMA_VERSION = 2;

/** Version of the browser <-> gateway AI request/response contract. */
export const AI_CONTRACT_VERSION = 1;

export const MASTERY_STATES = [
  'UNSEEN',
  'INTRODUCED',
  'DEVELOPING',
  'UNDERSTOOD',
  'EXAM_READY',
  'RETAINED',
] as const;

export const LEARNING_ACTIONS = [
  'TEACH_CONCEPT',
  'ASK_PERSONALIZED_QUESTION',
  'REQUEST_HANDWRITTEN_RESPONSE',
  'EVALUATE_RESPONSE',
  'PROVIDE_HINT',
  'RETEACH_WITH_NEW_ANALOGY',
  'TEST_ACADEMIC_RECALL',
  'TEST_UNFAMILIAR_APPLICATION',
  'GENERATE_FLASHCARDS',
  'REVIEW_PREVIOUS_CONCEPT',
  'ADVANCE_TO_NEXT_CONCEPT',
  'REPLAN_STUDY_SCHEDULE',
  'START_MOCK_EXAM',
  'END_STUDY_SESSION',
] as const;

export const ASSESSMENT_FORMATS = [
  'MULTIPLE_CHOICE',
  'SHORT_ANSWER',
  'LONG_ANSWER',
  'FILL_IN_THE_BLANK',
  'DEFINITION',
  'DIAGRAM',
  'SCENARIO',
  'COMPARISON',
  'CALCULATION',
] as const;

/**
 * Persisted question mode (master plan §6.1). Prevents a correct independent
 * assessment from looping into another independent test.
 */
export const QUESTION_MODES = ['scaffolded', 'independent', 'delayed', 'mock'] as const;

/** Phases of a study session, derived from the state diagram in master plan §6.1. */
export const SESSION_PHASES = [
  'SELECT_ACTIVITY',
  'TEACH',
  'REVIEW',
  'ASK',
  'AWAIT_RESPONSE',
  'INTERPRET_IMAGE',
  'AWAIT_CLARIFICATION',
  'GRADE',
  'REMEDIATE',
  'INDEPENDENT_TEST',
  'RECORD_EVIDENCE',
  'SCHEDULE_REVIEW',
  'ENDED',
] as const;

/** AI operations the gateway is willing to perform. The browser cannot add to this list. */
export const AI_OPERATIONS = [
  'diagnostic.ping',
  'profile.normalize',
  'document.classify',
  'course.extract_concepts',
  'course.consolidate_concepts',
  'course.infer_relationships',
  'course.map_exam_scope',
  'personalization.generate_context',
] as const;

export const PROVIDER_IDS = ['mock', 'groq'] as const;

export const PROVIDER_ERROR_CODES = [
  'INVALID_REQUEST',
  'UNSUPPORTED_OPERATION',
  'UNSUPPORTED_CAPABILITY',
  'PAYLOAD_TOO_LARGE',
  'FORBIDDEN_ORIGIN',
  'RATE_LIMITED',
  'PROVIDER_NOT_CONFIGURED',
  'PROVIDER_AUTH_FAILED',
  'PROVIDER_UNAVAILABLE',
  'PROVIDER_ERROR',
  'MALFORMED_OUTPUT',
  'TIMEOUT',
  'CANCELLED',
  'CONSENT_REQUIRED',
  'INTERNAL_ERROR',
] as const;

/** Hard size limits shared by the UI and validation layer. */
export const LIMITS = {
  courseTitleMax: 200,
  courseDescriptionMax: 2000,
  interestLabelMax: 120,
  interestsMax: 50,
  shortTextMax: 500,
  longTextMax: 20_000,
  fileNameMax: 255,
  /** Upper bound for a single stored document blob (bytes). */
  documentMaxBytes: 50 * 1024 * 1024,
  /** Upper bound for the bounded context object in an AI request (characters, serialized). */
  aiContextMaxChars: 8_000,
} as const;

// ---------------------------------------------------------------------------
// Phase 02 vocabularies
// ---------------------------------------------------------------------------

/** Kinds of course source documents (master plan §4.1, Phase 02 §8). */
export const DOCUMENT_KINDS = [
  'exam_outline',
  'lecture_slides',
  'lecture_notes',
  'textbook_reading',
  'previous_exam',
  'quiz',
  'assignment',
  'practice_assessment',
  'answer_key',
  'marking_rubric',
  'supplementary',
  'unknown',
] as const;

/** Document kinds whose content is assessment material rather than teaching content. */
export const ASSESSMENT_DOCUMENT_KINDS = ['previous_exam', 'quiz', 'assignment', 'practice_assessment'] as const;

export const DOCUMENT_STATUSES = [
  'uploaded',
  'parsing',
  'parsed',
  'awaiting_ai',
  'extracting_concepts',
  'partially_processed',
  'completed',
  'failed',
  'requires_visual_extraction',
  'cancelled',
] as const;

export const DOCUMENT_FORMATS = ['pdf', 'pptx', 'docx', 'markdown', 'text', 'image'] as const;

/** Resumable pipeline stages (Phase 02 §20). */
export const PIPELINE_STAGES = [
  'UPLOAD',
  'PARSE',
  'CLASSIFY',
  'CHUNK',
  'EXTRACT_CONCEPTS',
  'CONSOLIDATE',
  'BUILD_RELATIONSHIPS',
  'MAP_EXAM_SCOPE',
  'AUDIT_COVERAGE',
  'COMPLETE',
] as const;

/** Resumable background work. Profile normalization and personalization run as direct, cancellable requests. */
export const JOB_TYPES = ['document.process', 'course.build_graph'] as const;
export const JOB_STATUSES = ['queued', 'running', 'waiting', 'succeeded', 'failed', 'cancelled'] as const;

export const EXAM_RELEVANCE_LEVELS = [
  'EXPLICITLY_EXAMINABLE',
  'LIKELY_RELEVANT',
  'SUPPLEMENTARY',
  'EXPLICITLY_EXCLUDED',
  'UNKNOWN',
] as const;

export const EXAM_FORMATS = [
  'MULTIPLE_CHOICE',
  'SHORT_ANSWER',
  'LONG_ANSWER',
  'CALCULATIONS',
  'DIAGRAMS',
  'DEFINITIONS',
  'MIXED',
  'UNKNOWN',
] as const;

export const RELATION_TYPES = [
  'prerequisite',
  'related',
  'part_of',
  'causes',
  'contrasts_with',
  'applied_through',
  'assessed_alongside',
] as const;

/** How a chunk of source material is accounted for in the coverage audit (Phase 02 §16). */
export const CHUNK_COVERAGE_STATES = [
  'pending',
  'contributed',
  /** Exam outline material: used to determine exam scope, not mined for concepts. */
  'exam_scope',
  'supplementary',
  'assessment_only',
  'administrative',
  'duplicate',
  'needs_visual',
  'failed',
  'excluded',
] as const;

export const CHUNK_CONTENT_KINDS = ['content', 'outline', 'assessment_question', 'answer_key', 'speaker_notes'] as const;

export const INTEREST_CATEGORIES = [
  'technology',
  'business',
  'technology_and_business',
  'science',
  'sport_and_movement',
  'arts_and_creativity',
  'music',
  'games',
  'media_and_culture',
  'social_impact',
  'nature_and_outdoors',
  'making_and_hobbies',
  'other',
] as const;

export const FAMILIARITY_LEVELS = ['beginner', 'intermediate', 'advanced', 'expert', 'unknown'] as const;

/** Whether a profile attribute was said by the student, inferred by an AI, or edited by the student. */
export const PROVENANCE_KINDS = ['student_stated', 'inferred', 'student_edited', 'synthetic'] as const;

/**
 * Fixed vocabulary of structural patterns. The model tags concepts and
 * interests with these once; matching them afterwards is local and free,
 * which keeps personalization from consuming provider quota.
 */
export const STRUCTURAL_THEMES = [
  'scarcity_and_competition',
  'supply_and_demand',
  'growth_and_compounding',
  'feedback_loops',
  'cause_and_effect_chains',
  'incentives_and_decisions',
  'systems_and_networks',
  'processes_and_sequences',
  'classification_and_hierarchy',
  'balance_and_equilibrium',
  'risk_and_uncertainty',
  'measurement_and_comparison',
  'training_and_adaptation',
  'structure_and_function',
  'transformation_and_conversion',
] as const;

/** Versions recorded on derived records so stale data can be detected and regenerated. */
export const PIPELINE_VERSIONS = {
  parser: '2.0.0',
  chunking: '2.0.0',
  extraction: '2.0.0',
} as const;

/**
 * Request budgets sized for Groq's published free tier (8,000 tokens/minute per
 * model, checked live on 2026-12-09). Each request must fit comfortably inside
 * one minute's token allowance, including its output budget.
 */
export const AI_BUDGETS = {
  maxRequestTokens: 6_000,
  profileMarkdownMaxChars: 12_000,
  interviewAnswerMaxChars: 1_500,
  extractionSourceMaxChars: 5_000,
  extractionTotalMaxChars: 7_000,
  existingTitlesMax: 40,
  classifyExcerptMaxChars: 3_000,
  relationshipConceptsMax: 30,
  scopeConceptsMax: 80,
  consolidationPairsMax: 15,
  personalizationSourceMaxChars: 1_500,
  scopeOutlineTotalMaxChars: 5_500,
} as const;
