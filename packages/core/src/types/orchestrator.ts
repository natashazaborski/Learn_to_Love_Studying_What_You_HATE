/**
 * Contract for the future learning orchestrator (Phase 03). Not implemented yet.
 *
 * The orchestrator is split into five strictly separated responsibilities:
 *
 *  1. ActionSelector     – deterministic, pure: chooses the next LearningAction.
 *  2. ContentGenerator   – asks the gateway for educational content for that action.
 *  3. Validation         – Zod-validates generated content and source references.
 *  4. TransitionApplier  – the only component allowed to write state, in one transaction.
 *  5. UI rendering       – renders validated content; never calls providers directly.
 *
 * The AI never mutates the database and never chooses arbitrary actions: it may
 * only *suggest* an action inside validated output, which the ActionSelector is
 * free to ignore.
 */
import type {
  Concept,
  ConceptDependency,
  Course,
  DocumentChunk,
  Evaluation,
  Flashcard,
  LearningAction,
  LearningProfile,
  MasteryRecord,
  Misconception,
  Question,
  QuestionMode,
  SourceReference,
  StudentResponse,
  StudySession,
} from './index';

export interface OrchestratorContext {
  now: string;
  profile: LearningProfile | null;
  course: Course;
  knowledgeGraph: { concepts: Concept[]; dependencies: ConceptDependency[] };
  session: StudySession;
  /** Only the retrieved chunks relevant to the current concept, never the whole course. */
  relevantSources: Array<{ chunk: DocumentChunk; reference: SourceReference }>;
  mastery: MasteryRecord[];
  latest: { question: Question; response: StudentResponse; evaluation: Evaluation | null } | null;
  outstandingMisconceptions: Misconception[];
  /** Null when the student has not set availability. */
  remainingStudyMinutes: number | null;
  dueReviews: Flashcard[];
}

export interface ActionDecision {
  action: LearningAction;
  conceptId?: string;
  questionMode?: QuestionMode;
  /** Human-readable reason shown to the student ("why am I doing this?"). */
  reason: string;
}

/** Deterministic and side-effect free: same context, same decision. */
export interface ActionSelector {
  selectNextAction(context: OrchestratorContext): ActionDecision;
}

export interface ContentGenerator<TContent> {
  generate(decision: ActionDecision, context: OrchestratorContext, signal: AbortSignal): Promise<TContent>;
}

/** Applies a validated decision + content as one atomic, idempotent persistence step. */
export interface TransitionApplier<TContent> {
  apply(input: { decision: ActionDecision; content: TContent; idempotencyKey: string }): Promise<void>;
}
