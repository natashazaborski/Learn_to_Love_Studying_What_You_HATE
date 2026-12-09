import type {
  AiOperation,
  ModelCapabilities,
  ModelMessage,
  ModelProvider,
  ModelRequest,
  ModelResult,
  TokenUsage,
} from '@study-coach/core';
import { SYNTHETIC_TUTOR_TURN } from '@study-coach/fixtures';
import { abortError, providerErrors } from './errors';
import { parseStructuredOutput } from './structured-output';

export const MOCK_MODEL_ID = 'mock/synthetic-v1';

/** Deterministic synthetic outputs per operation. Clearly labelled as mock data. */
export const DEFAULT_MOCK_OUTPUTS: Record<AiOperation, unknown> = {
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
 * Works without network access or credentials. Produces deterministic output
 * from synthetic fixtures and can simulate malformed output, rate limits,
 * timeouts and provider failures for reproducible tests.
 */
export class MockProvider implements ModelProvider {
  readonly id = 'mock' as const;
  readonly configured = true;
  private readonly outputs: Record<AiOperation, unknown>;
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
      return { ...base, ok: false, error: providerErrors.rateLimited(MOCK_RATE_LIMIT_RETRY_AFTER_MS) };
    }
    if (simulate === 'provider_error') {
      return { ...base, ok: false, error: providerErrors.unavailable() };
    }

    if (request.output.kind === 'text') {
      const text = `Synthetic mock response for ${request.operation}. No AI model was called.`;
      return { ...base, ok: true, output: text as T, usage: usageFor(request.messages, text) };
    }

    const raw = simulate === 'malformed_output' ? MALFORMED_MOCK_OUTPUT : JSON.stringify(this.outputs[request.operation]);
    const parsed = parseStructuredOutput(raw, request.output.schema);
    const usage = usageFor(request.messages, raw);
    if (!parsed.ok) return { ...base, ok: false, error: parsed.error, usage };
    return { ...base, ok: true, output: parsed.value, usage, warnings: ['Mock provider: synthetic data, not model output.'] };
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
