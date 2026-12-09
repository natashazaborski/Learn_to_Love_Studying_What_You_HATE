import Groq, {
  APIConnectionError,
  APIConnectionTimeoutError,
  APIError,
  APIUserAbortError,
  AuthenticationError,
  BadRequestError,
  NotFoundError,
  PermissionDeniedError,
  RateLimitError,
} from 'groq-sdk';
import type {
  ModelCapabilities,
  ModelMessage,
  ModelProvider,
  ModelRequest,
  ModelResult,
  ProviderError,
} from '@study-coach/core';
import { abortError, parseRetryAfterMs, providerErrors } from './errors';
import { parseStructuredOutput } from './structured-output';

/**
 * Known model capabilities. Unknown models get conservative defaults (JSON
 * mode only, no strict schema, no vision). Verify against Groq's live model
 * catalog before relying on any entry: https://console.groq.com/docs/models
 */
const KNOWN_MODELS: Record<string, ModelCapabilities & { reasoning: boolean }> = {
  'openai/gpt-oss-120b': { text: true, structuredJson: true, strictJsonSchema: true, vision: false, reasoning: true },
  'openai/gpt-oss-20b': { text: true, structuredJson: true, strictJsonSchema: true, vision: false, reasoning: true },
};

const UNKNOWN_MODEL = { text: true, structuredJson: true, strictJsonSchema: false, vision: false, reasoning: false };

/** The subset of the Groq SDK this adapter uses; allows tests to inject a client. */
type ChatCompletionCreate = Groq['chat']['completions']['create'];

export interface GroqProviderOptions {
  apiKey: string | null;
  timeoutMs: number;
  /** For tests only (points the real SDK at a local fake server). Never read from the environment. */
  baseURL?: string;
}

export class GroqProvider implements ModelProvider {
  readonly id = 'groq' as const;
  readonly configured: boolean;
  private readonly client: Groq | null;

  constructor(options: GroqProviderOptions) {
    this.configured = Boolean(options.apiKey);
    this.client = options.apiKey
      ? new Groq({
          apiKey: options.apiKey,
          // Explicit so a stray GROQ_BASE_URL environment variable can never redirect credentials.
          baseURL: options.baseURL ?? 'https://api.groq.com',
          // The gateway owns retry policy; the SDK must not silently multiply requests or quota use.
          maxRetries: 0,
          timeout: options.timeoutMs + 1_000,
          // The SDK must never log requests, headers or bodies.
          logLevel: 'off',
          dangerouslyAllowBrowser: false,
        })
      : null;
  }

  capabilities(model: string): ModelCapabilities {
    const { reasoning: _reasoning, ...capabilities } = KNOWN_MODELS[model] ?? UNKNOWN_MODEL;
    return capabilities;
  }

  async generate<T>(request: ModelRequest<T>): Promise<ModelResult<T>> {
    const base = { providerId: this.id, model: request.model, requestId: request.requestId, warnings: [] as string[] };
    if (!this.client) return { ...base, ok: false, error: providerErrors.notConfigured() };

    const info = KNOWN_MODELS[request.model] ?? UNKNOWN_MODEL;
    const usesImages = request.messages.some((m) => m.content.some((part) => part.type === 'image'));
    if (usesImages && !info.vision) {
      return { ...base, ok: false, error: providerErrors.unsupportedCapability('vision', request.model) };
    }
    if (request.output.kind === 'json' && !info.structuredJson) {
      return { ...base, ok: false, error: providerErrors.unsupportedCapability('structuredJson', request.model) };
    }
    if (request.signal.aborted) return { ...base, ok: false, error: abortError(request.signal) };

    const output = request.output;
    const responseFormat =
      output.kind === 'text'
        ? undefined
        : info.strictJsonSchema
          ? {
              type: 'json_schema' as const,
              json_schema: { name: output.schemaName, schema: output.jsonSchema, strict: true },
            }
          : { type: 'json_object' as const };

    const create: ChatCompletionCreate = this.client.chat.completions.create.bind(this.client.chat.completions);
    try {
      const completion = await create(
        {
          model: request.model,
          messages: toGroqMessages(request.messages),
          max_completion_tokens: request.maxOutputTokens,
          ...(request.temperature !== undefined ? { temperature: request.temperature } : {}),
          ...(info.reasoning ? { reasoning_effort: 'low' as const } : {}),
          ...(responseFormat ? { response_format: responseFormat } : {}),
          stream: false,
        },
        { signal: request.signal },
      );

      const choice = completion.choices[0];
      const usage = completion.usage
        ? {
            promptTokens: completion.usage.prompt_tokens,
            completionTokens: completion.usage.completion_tokens,
            totalTokens: completion.usage.total_tokens,
          }
        : undefined;
      const warnings: string[] = [];
      if (choice?.finish_reason === 'length') warnings.push('The response reached the output token limit and may be incomplete.');

      const content = choice?.message.content ?? null;
      if (output.kind === 'text') {
        if (!content) return { ...base, warnings, ok: false, error: providerErrors.malformed('The AI provider returned an empty response.'), ...(usage ? { usage } : {}) };
        return { ...base, warnings, ok: true, output: content as T, ...(usage ? { usage } : {}) };
      }
      const parsed = parseStructuredOutput(content, output.schema);
      if (!parsed.ok) return { ...base, warnings, ok: false, error: parsed.error, ...(usage ? { usage } : {}) };
      return { ...base, warnings, ok: true, output: parsed.value, ...(usage ? { usage } : {}) };
    } catch (error) {
      return { ...base, ok: false, error: mapGroqError(error, request.signal) };
    }
  }
}

function toGroqMessages(messages: ModelMessage[]) {
  return messages.map((message) => {
    if (message.role === 'system') {
      const text = message.content.map((part) => (part.type === 'text' ? part.text : '')).join('\n\n');
      return { role: 'system' as const, content: text };
    }
    return {
      role: 'user' as const,
      content: message.content.map((part) =>
        part.type === 'text'
          ? { type: 'text' as const, text: part.text }
          : { type: 'image_url' as const, image_url: { url: `data:${part.mimeType};base64,${part.dataBase64}` } },
      ),
    };
  });
}

/**
 * Maps SDK errors to normalized provider errors. Raw provider messages are not
 * forwarded because they can echo request content.
 */
export function mapGroqError(error: unknown, signal: AbortSignal): ProviderError {
  if (signal.aborted) return abortError(signal);
  if (error instanceof APIUserAbortError) return providerErrors.cancelled();
  if (error instanceof APIConnectionTimeoutError) return providerErrors.timeout();
  if (error instanceof APIConnectionError) return providerErrors.unavailable();
  if (error instanceof RateLimitError) return providerErrors.rateLimited(parseRetryAfterMs(error.headers));
  if (error instanceof AuthenticationError || error instanceof PermissionDeniedError) return providerErrors.authFailed();
  if (error instanceof NotFoundError) {
    return providerErrors.providerError('The configured model was not found. Check the model identifiers in the gateway environment.');
  }
  if (error instanceof BadRequestError) {
    const code = readErrorCode(error.error);
    if (code === 'json_validate_failed') return providerErrors.malformed();
    return providerErrors.providerError('The AI provider rejected the request.');
  }
  if (error instanceof APIError && typeof error.status === 'number' && error.status >= 500) {
    return providerErrors.unavailable();
  }
  if (error instanceof APIError) return providerErrors.providerError();
  return providerErrors.internal();
}

function readErrorCode(body: unknown): string | undefined {
  if (typeof body !== 'object' || body === null) return undefined;
  const inner = 'error' in body ? (body as { error: unknown }).error : body;
  if (typeof inner === 'object' && inner !== null && 'code' in inner) {
    const code = (inner as { code: unknown }).code;
    return typeof code === 'string' ? code : undefined;
  }
  return undefined;
}
