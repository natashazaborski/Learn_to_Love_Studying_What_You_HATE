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
import { abortError, parseRateLimitHeaders, parseRetryAfterMs, providerErrors } from './errors';
import { parseStructuredOutput } from './structured-output';

interface GroqModelInfo extends ModelCapabilities {
  /** Reasoning model: accepts `reasoning_effort` and `include_reasoning`. */
  reasoning: boolean;
}

/**
 * Known model capabilities, verified live on 2026-12-09 against this
 * account's model catalog: both gpt-oss models accepted
 * `reasoning_effort: "low"`, `include_reasoning: false`, `json_object` and
 * `json_schema` with `strict: true`.
 *
 * Note: Groq checks strict JSON schema *after* generation for these models
 * and answers 400 `json_validate_failed` (with `failed_generation`) when the
 * output does not match, so the gateway's bounded repair step is required.
 * Unknown models get conservative defaults (JSON mode only, no reasoning params).
 */
const KNOWN_MODELS: Record<string, GroqModelInfo> = {
  'openai/gpt-oss-120b': { text: true, structuredJson: true, strictJsonSchema: true, vision: false, reasoning: true },
  'openai/gpt-oss-20b': { text: true, structuredJson: true, strictJsonSchema: true, vision: false, reasoning: true },
};

const UNKNOWN_MODEL: GroqModelInfo = { text: true, structuredJson: true, strictJsonSchema: false, vision: false, reasoning: false };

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
          // The gateway and client own retry policy; the SDK must not silently multiply requests or quota use.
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
          ? { type: 'json_schema' as const, json_schema: { name: output.schemaName, schema: output.jsonSchema, strict: true } }
          : { type: 'json_object' as const };

    try {
      const { data: completion, response } = await this.client.chat.completions
        .create(
          {
            model: request.model,
            messages: toGroqMessages(request.messages),
            max_completion_tokens: request.maxOutputTokens,
            ...(request.temperature !== undefined ? { temperature: request.temperature } : {}),
            // Low effort keeps reasoning tokens (which count against quota) small; the
            // reasoning text itself is not needed and is not returned.
            ...(info.reasoning ? { reasoning_effort: 'low' as const, include_reasoning: false } : {}),
            ...(responseFormat ? { response_format: responseFormat } : {}),
            stream: false,
          },
          { signal: request.signal },
        )
        .withResponse();

      const rateLimit = parseRateLimitHeaders(response.headers);
      const choice = completion.choices[0];
      const usage = completion.usage
        ? {
            promptTokens: completion.usage.prompt_tokens,
            completionTokens: completion.usage.completion_tokens,
            totalTokens: completion.usage.total_tokens,
          }
        : undefined;
      const meta = { ...base, ...(usage ? { usage } : {}), ...(rateLimit ? { rateLimit } : {}) };
      const warnings: string[] = [];
      if (choice?.finish_reason === 'length') warnings.push('The response reached the output token limit and may be incomplete.');

      const content = choice?.message.content ?? null;
      if (output.kind === 'text') {
        if (!content) return { ...meta, warnings, ok: false, error: providerErrors.malformed('The AI provider returned an empty response.') };
        return { ...meta, warnings, ok: true, output: content as T };
      }
      const parsed = parseStructuredOutput(content, output.schema);
      if (!parsed.ok) {
        return {
          ...meta,
          warnings,
          ok: false,
          error: parsed.error,
          ...(content ? { repairable: { rawOutput: content, issue: parsed.error.message } } : {}),
        };
      }
      return { ...meta, warnings, ok: true, output: parsed.value };
    } catch (error) {
      const mapped = mapGroqError(error, request.signal);
      const headers = error instanceof APIError ? (error.headers as Headers | undefined) : undefined;
      const rateLimit = parseRateLimitHeaders(headers);
      const repairable = error instanceof BadRequestError ? readFailedGeneration(error.error) : undefined;
      return { ...base, ...(rateLimit ? { rateLimit } : {}), ok: false, error: mapped, ...(repairable ? { repairable } : {}) };
    }
  }
}

function joinText(message: ModelMessage): string {
  return message.content.map((part) => (part.type === 'text' ? part.text : '')).join('\n\n');
}

function toGroqMessages(messages: ModelMessage[]) {
  return messages.map((message) => {
    if (message.role === 'system') return { role: 'system' as const, content: joinText(message) };
    if (message.role === 'assistant') return { role: 'assistant' as const, content: joinText(message) };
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
  if (error instanceof APIError && error.status === 413) {
    return providerErrors.providerError('The request was too large for the provider. Try a smaller document section.');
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

function errorObject(body: unknown): Record<string, unknown> | undefined {
  if (typeof body !== 'object' || body === null) return undefined;
  const inner = 'error' in body ? (body as { error: unknown }).error : body;
  return typeof inner === 'object' && inner !== null ? (inner as Record<string, unknown>) : undefined;
}

function readErrorCode(body: unknown): string | undefined {
  const code = errorObject(body)?.code;
  return typeof code === 'string' ? code : undefined;
}

/** Groq returns the rejected generation for json_validate_failed; it is used once for repair. */
function readFailedGeneration(body: unknown): { rawOutput: string; issue: string } | undefined {
  const inner = errorObject(body);
  if (!inner || inner.code !== 'json_validate_failed' || typeof inner.failed_generation !== 'string') return undefined;
  const message = typeof inner.message === 'string' ? inner.message : '';
  // Keep only the schema-path part of Groq's message (e.g. "'/tutorTurn' … expected object, but got array").
  const issue = /jsonschema:\s*(.{0,240})/.exec(message)?.[1] ?? 'output did not match the schema';
  return { rawOutput: inner.failed_generation.slice(0, 12_000), issue };
}
