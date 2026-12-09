import {
  AI_CONTRACT_VERSION,
  AI_OPERATION_CONTRACTS,
  AiResponseSchema,
  GatewayHealthSchema,
  type AiOperation,
  type AiResponseMeta,
  type GatewayHealth,
  type MockSimulation,
  type OperationInput,
  type OperationOutput,
  type ProviderErrorCode,
  type RateLimitSnapshot,
  type TokenUsage,
} from '@study-coach/core';
import { newId } from '../lib/crypto';

/**
 * Browser client for the local gateway. It talks only to same-origin `/api`
 * (proxied to the loopback gateway in development) and never handles provider
 * credentials. Every response is validated before use.
 */

export type ClientErrorCode = ProviderErrorCode | 'NETWORK_ERROR' | 'INVALID_RESPONSE' | 'CLIENT_TIMEOUT' | 'BUDGET_EXCEEDED';

export interface ClientError {
  /** Development only: the unvalidated model output for malformed responses (gateway debug flag). Never saved. */
  debug?: { rawOutput: string; issue: string };
  code: ClientErrorCode;
  message: string;
  retryable: boolean;
  retryAfterMs?: number;
  httpStatus?: number;
}

export type ClientResult<T> = { ok: true; data: T } | { ok: false; error: ClientError };

export interface ClientOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  baseUrl?: string;
}

const NETWORK_ERROR: ClientError = {
  code: 'NETWORK_ERROR',
  message: 'Could not reach the local AI gateway. Check that it is running (pnpm dev starts it).',
  retryable: true,
};

async function request(path: string, init: RequestInit, options: ClientOptions): Promise<ClientResult<{ status: number; body: unknown }>> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeout = AbortSignal.timeout(options.timeoutMs ?? 10_000);
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
  let response: Response;
  try {
    response = await fetchImpl(`${options.baseUrl ?? ''}${path}`, { ...init, signal, credentials: 'same-origin' });
  } catch {
    if (timeout.aborted) {
      return { ok: false, error: { code: 'CLIENT_TIMEOUT', message: 'The gateway did not respond in time.', retryable: true } };
    }
    if (options.signal?.aborted) {
      return { ok: false, error: { code: 'CANCELLED', message: 'The request was cancelled.', retryable: true } };
    }
    return { ok: false, error: NETWORK_ERROR };
  }
  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.includes('application/json')) {
    // A dev proxy answering for a stopped gateway returns plain text or HTML.
    return { ok: false, error: { ...NETWORK_ERROR, httpStatus: response.status } };
  }
  try {
    return { ok: true, data: { status: response.status, body: await response.json() } };
  } catch {
    return {
      ok: false,
      error: { code: 'INVALID_RESPONSE', message: 'The gateway sent a response that could not be read.', retryable: true, httpStatus: response.status },
    };
  }
}

export async function fetchGatewayHealth(options: ClientOptions = {}): Promise<ClientResult<GatewayHealth>> {
  const result = await request('/api/health', { method: 'GET', headers: { Accept: 'application/json' } }, options);
  if (!result.ok) return result;
  const parsed = GatewayHealthSchema.safeParse(result.data.body);
  if (!parsed.success) {
    return {
      ok: false,
      error: { code: 'INVALID_RESPONSE', message: 'The gateway health response was not recognised.', retryable: false, httpStatus: result.data.status },
    };
  }
  return { ok: true, data: parsed.data };
}

export interface OperationSuccess<Op extends AiOperation> {
  output: OperationOutput<Op>;
  meta: AiResponseMeta;
}

export interface OperationFailure extends ClientError {
  /** Usage and rate-limit state reported with the failure, when the provider was reached. */
  usage?: TokenUsage;
  rateLimit?: RateLimitSnapshot;
}

/**
 * Calls one allow-listed operation through the gateway and validates the
 * output against the shared contract before returning it. The browser sends
 * only the operation name and bounded input; prompts and models are chosen by the gateway.
 */
export async function callAiOperation<Op extends AiOperation>(
  operation: Op,
  input: OperationInput<Op>,
  options: ClientOptions & { simulate?: MockSimulation } = {},
): Promise<{ ok: true; data: OperationSuccess<Op> } | { ok: false; error: OperationFailure }> {
  const body = {
    requestId: newId(),
    operation,
    schemaVersion: AI_CONTRACT_VERSION,
    input,
    ...(options.simulate && options.simulate !== 'success' ? { params: { simulate: options.simulate } } : {}),
  };
  const result = await request(
    '/api/ai',
    { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body) },
    { timeoutMs: 90_000, ...options },
  );
  if (!result.ok) return result;
  const parsed = AiResponseSchema.safeParse(result.data.body);
  if (!parsed.success) {
    return {
      ok: false,
      error: { code: 'INVALID_RESPONSE', message: 'The gateway response did not match the expected format.', retryable: false, httpStatus: result.data.status },
    };
  }
  if (!parsed.data.ok) {
    const { error, meta, debug } = parsed.data;
    return {
      ok: false,
      error: {
        code: error.code,
        message: error.message,
        retryable: error.retryable,
        httpStatus: result.data.status,
        ...(error.code === 'RATE_LIMITED' && error.retryAfterMs !== undefined ? { retryAfterMs: error.retryAfterMs } : {}),
        ...(meta?.usage ? { usage: meta.usage } : {}),
        ...(meta?.rateLimit ? { rateLimit: meta.rateLimit } : {}),
        ...(debug ? { debug } : {}),
      },
    };
  }
  // Validate again in the browser: the gateway is trusted for prompts, not for skipping checks.
  const output = AI_OPERATION_CONTRACTS[operation].output.safeParse(parsed.data.output);
  if (!output.success) {
    return { ok: false, error: { code: 'MALFORMED_OUTPUT', message: 'The AI output did not match the expected format.', retryable: true } };
  }
  return { ok: true, data: { output: output.data as OperationOutput<Op>, meta: parsed.data.meta } };
}

/**
 * Runs the restricted connection test. Sends only a fixed probe; no student
 * content is included. `simulate` is accepted by the gateway in mock mode only.
 */
export async function runDiagnostic(
  options: ClientOptions & { simulate?: MockSimulation } = {},
): Promise<ClientResult<OperationSuccess<'diagnostic.ping'>>> {
  return callAiOperation('diagnostic.ping', { probe: 'connection-test' }, { timeoutMs: 45_000, ...options });
}
