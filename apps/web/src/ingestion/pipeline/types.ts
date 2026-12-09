import type { AiOperation, DocumentFormat, LocalJob, OperationInput, PipelineStage } from '@study-coach/core';
import type { StudyCoachDB } from '../../db';
import type { AiCallOptions, AiCallResult } from '../../providers/ai-service';
import type { ClientError } from '../../providers/gateway-client';
import type { ParsedDocument } from '../types';

/** The part of AiService the pipeline needs (lets tests inject a fake). */
export interface AiLike {
  call<Op extends AiOperation>(operation: Op, input: OperationInput<Op>, options?: AiCallOptions): Promise<AiCallResult<Op>>;
}

export type ParseFn = (bytes: Uint8Array, format: DocumentFormat, signal?: AbortSignal) => Promise<ParsedDocument>;

export interface PipelineDeps {
  db: StudyCoachDB;
  ai: AiLike;
  parse: ParseFn;
}

export type StageOutcome =
  | { kind: 'done' }
  /** Transient failure: try again later (backoff unless retryAfterMs is given). */
  | { kind: 'retry'; code: string; message: string; retryAfterMs?: number }
  /** Not a failure: waiting for something (consent, budget reset, other jobs). Attempts are not consumed. */
  | { kind: 'wait'; reason: string; untilMs?: number }
  | { kind: 'fail'; code: string; message: string }
  | { kind: 'cancelled' };

export interface JobContext {
  job: LocalJob;
  deps: PipelineDeps;
  signal: AbortSignal;
  /**
   * Persists stage and progress and renews the lease. Returns false when the
   * job was cancelled or the lease lost, in which case the handler must stop.
   */
  checkpoint(stage: PipelineStage, progress?: { completed: number; total: number }): Promise<boolean>;
  /** Clears the attempt counter after real progress, so long jobs are not failed by intermittent rate limits. */
  progressMade(): void;
}

const RETRYABLE = new Set(['RATE_LIMITED', 'TIMEOUT', 'PROVIDER_UNAVAILABLE', 'MALFORMED_OUTPUT', 'NETWORK_ERROR', 'CLIENT_TIMEOUT', 'INVALID_RESPONSE', 'CANCELLED']);

/** Maps an AI call failure to a pipeline outcome. */
export function outcomeFromAiError(error: ClientError): StageOutcome {
  if (error.code === 'CONSENT_REQUIRED') return { kind: 'wait', reason: `consent: ${error.message}` };
  if (error.code === 'BUDGET_EXCEEDED') {
    const tomorrow = new Date();
    tomorrow.setHours(24, 0, 5, 0);
    return { kind: 'wait', reason: error.message, untilMs: tomorrow.getTime() };
  }
  if (RETRYABLE.has(error.code) || error.retryable) {
    return { kind: 'retry', code: error.code, message: error.message, ...(error.retryAfterMs !== undefined ? { retryAfterMs: error.retryAfterMs } : {}) };
  }
  return { kind: 'fail', code: error.code, message: error.message };
}
