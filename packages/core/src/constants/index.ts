/**
 * Canonical vocabularies shared by the browser app and the gateway.
 * Changing any of these is a contract change: bump DATA_SCHEMA_VERSION or
 * AI_CONTRACT_VERSION as appropriate.
 */

export const APP_VERSION = '0.1.0';

/** Version of the persisted record shapes (mirrors the latest Dexie schema version). */
export const DATA_SCHEMA_VERSION = 1;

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
export const AI_OPERATIONS = ['diagnostic.ping'] as const;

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
