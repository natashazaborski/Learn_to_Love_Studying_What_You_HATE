import type {
  AiOperation,
  ModelCapabilities,
  ModelMessage,
  ModelProvider,
  ModelRequest,
  ModelResult,
  TokenUsage,
} from '@study-coach/core';
import { SYNTHETIC_TUTOR_TURN } from '@study-coach/fixtures/economics';
import { abortError, providerErrors } from './errors';
import { parseStructuredOutput } from './structured-output';

export const MOCK_MODEL_ID = 'mock/synthetic-v1';

/** Fallback synthetic outputs when an operation does not supply a deterministic mock output. */
export const DEFAULT_MOCK_OUTPUTS: Partial<Record<AiOperation, unknown>> = {
  'diagnostic.ping': SYNTHETIC_TUTOR_TURN,
};

/** Truncated JSON used to exercise the malformed-output path. */
export const MALFORMED_MOCK_OUTPUT = '{"isSyntheticContent": true, "message": "truncated';

export const MOCK_RATE_LIMIT_RETRY_AFTER_MS = 20_000;

export interface MockProviderOptions {
  outputs?: Partial<Record<AiOperation, unknown>>;
  /** Optional artificial latency, still cancellable. */
  latencyMs?: number;
}

/**
 * Works without network access or credentials. Produces deterministic
 * synthetic output (from fixtures or the operation's own deterministic mock
 * generator) and can simulate malformed output, rate limits, timeouts and
 * provider failures for reproducible tests. Its output is never model output.
 */
export class MockProvider implements ModelProvider {
  readonly id = 'mock' as const;
  readonly configured = true;
  private readonly outputs: Partial<Record<AiOperation, unknown>>;
  private readonly latencyMs: number;

  constructor(options: MockProviderOptions = {}) {
    this.outputs = { ...DEFAULT_MOCK_OUTPUTS, ...options.outputs };
    this.latencyMs = options.latencyMs ?? 0;
  }

  capabilities(): ModelCapabilities {
    return { text: true, structuredJson: true, strictJsonSchema: true, vision: false };
  }

  async generate<T>(request: ModelRequest<T>): Promise<ModelResult<T>> {
    const base = { providerId: this.id, model: request.model, requestId: request.requestId, warnings: [] as string[] };

    if (hasImages(request.messages)) {
      return { ...base, ok: false, error: providerErrors.unsupportedCapability('vision', request.model) };
    }
    if (request.signal.aborted) return { ...base, ok: false, error: abortError(request.signal) };

    const simulate = request.mock?.simulate ?? 'success';
    if (simulate === 'timeout') {
      // Behave like a provider that never answers: resolve only when the gateway aborts.
      await waitForAbort(request.signal);
      return { ...base, ok: false, error: abortError(request.signal) };
    }
    if (this.latencyMs > 0) {
      const completed = await delay(this.latencyMs, request.signal);
      if (!completed) return { ...base, ok: false, error: abortError(request.signal) };
    }
    if (simulate === 'rate_limited') {
      return {
        ...base,
        ok: false,
        error: providerErrors.rateLimited(MOCK_RATE_LIMIT_RETRY_AFTER_MS),
        rateLimit: { remainingRequests: 0, resetRequestsMs: MOCK_RATE_LIMIT_RETRY_AFTER_MS },
      };
    }
    if (simulate === 'provider_error') {
      return { ...base, ok: false, error: providerErrors.unavailable() };
    }

    if (request.output.kind === 'text') {
      const text = `Synthetic mock response for ${request.operation}. No AI model was called.`;
      return { ...base, ok: true, output: text as T, usage: usageFor(request.messages, text) };
    }

    const isRepairAttempt = request.messages.some((message) => message.role === 'assistant');
    const malformed = simulate === 'malformed_output' || (simulate === 'malformed_once' && !isRepairAttempt);
    const output = request.mock?.output ?? this.outputs[request.operation];
    const raw = malformed ? MALFORMED_MOCK_OUTPUT : JSON.stringify(output ?? null);
    const parsed = parseStructuredOutput(raw, request.output.schema);
    const usage = usageFor(request.messages, raw);
    if (!parsed.ok) return { ...base, ok: false, error: parsed.error, usage, repairable: { rawOutput: raw, issue: parsed.error.message } };
    return {
      ...base,
      ok: true,
      output: parsed.value,
      usage,
      rateLimit: { remainingRequests: 999, remainingTokens: 8_000, resetTokensMs: 0 },
      warnings: ['Mock provider: synthetic data, not model output.'],
    };
  }
}

function hasImages(messages: ModelMessage[]): boolean {
  return messages.some((message) => message.content.some((part) => part.type === 'image'));
}

/** Deterministic token estimate (~4 characters per token) so usage reporting can be tested. */
function usageFor(messages: ModelMessage[], output: string): TokenUsage {
  const promptChars = messages
    .flatMap((message) => message.content)
    .reduce((sum, part) => sum + (part.type === 'text' ? part.text.length : 0), 0);
  const promptTokens = Math.ceil(promptChars / 4);
  const completionTokens = Math.ceil(output.length / 4);
  return { promptTokens, completionTokens, totalTokens: promptTokens + completionTokens };
}

function waitForAbort(signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    signal.addEventListener('abort', () => resolve(), { once: true });
  });
}

/** Resolves true after `ms`, or false as soon as the signal aborts. */
function delay(ms: number, signal: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(true), ms);
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        resolve(false);
      },
      { once: true },
    );
  });
}
