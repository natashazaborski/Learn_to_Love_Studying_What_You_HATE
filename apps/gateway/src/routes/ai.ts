import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import {
  AI_BUDGETS,
  AiRequestEnvelopeSchema,
  requestSchemaFor,
  type AiOperation,
  type AiSuccessResponse,
  type MockSimulation,
  type ModelMessage,
  type ModelProvider,
  type ModelResult,
  type TokenUsage,
} from '@study-coach/core';
import { REPAIR_INSTRUCTION } from '@study-coach/prompts';
import { modelFor } from '../adapters';
import { abortError, providerErrors } from '../adapters/errors';
import type { AppDeps } from '../app';
import { FixedWindowRateLimiter } from '../guards/rate-limit';
import { OPERATIONS, estimateRequestTokens, isAllowedOperation, operationPromptVersion, toProviderJsonSchema, type OperationDefinition } from '../operations';
import type { GatewayEnv } from '../types';
import { errorResponse, gatewayError } from './respond';

/** Max characters of a rejected output fed back for repair (keeps the repair request inside the token budget). */
const REPAIR_RAW_MAX_CHARS = 4_000;
/** A repair request may exceed the normal budget by this much (it carries the rejected output). */
const REPAIR_TOKEN_ALLOWANCE = 1_500;

function addUsage(a: TokenUsage | undefined, b: TokenUsage | undefined): TokenUsage | undefined {
  if (!a) return b;
  if (!b) return a;
  return {
    promptTokens: a.promptTokens + b.promptTokens,
    completionTokens: a.completionTokens + b.completionTokens,
    totalTokens: a.totalTokens + b.totalTokens,
  };
}

/** Runs the provider, answering on abort even if an adapter ignores its signal. */
function generateWithDeadline(provider: ModelProvider, request: Parameters<ModelProvider['generate']>[0]): Promise<ModelResult<unknown>> {
  const { signal } = request;
  return Promise.race([
    provider.generate(request),
    new Promise<ModelResult<unknown>>((resolve) => {
      const onAbort = () =>
        resolve({ ok: false, error: abortError(signal), providerId: provider.id, model: request.model, requestId: request.requestId, warnings: [] });
      if (signal.aborted) onAbort();
      else signal.addEventListener('abort', onAbort, { once: true });
    }),
  ]);
}

interface RunResult {
  result: ModelResult<unknown>;
  usage: TokenUsage | undefined;
  repaired: boolean;
}

/**
 * Generates structured output with at most `maxRepairAttempts` (0 or 1)
 * bounded repair requests for malformed output. Repair sends the rejected
 * output and the validation problem back once; it is never retried further.
 */
async function runWithRepair(
  provider: ModelProvider,
  definition: OperationDefinition<unknown, unknown>,
  input: unknown,
  ctx: { requestId: string; operation: AiOperation; model: string; signal: AbortSignal; simulate?: MockSimulation },
): Promise<RunResult> {
  const messages = definition.buildMessages(input);
  const base = {
    requestId: ctx.requestId,
    operation: ctx.operation,
    model: ctx.model,
    output: {
      kind: 'json' as const,
      schemaName: definition.schemaName,
      schema: definition.outputSchema,
      jsonSchema: toProviderJsonSchema(definition.outputSchema),
    },
    maxOutputTokens: definition.maxOutputTokens,
    temperature: 0.2,
    signal: ctx.signal,
    ...(provider.id === 'mock' ? { mock: { output: definition.mock(input), ...(ctx.simulate ? { simulate: ctx.simulate } : {}) } } : {}),
  };

  const first = await generateWithDeadline(provider, { ...base, messages });
  if (first.ok || first.error.code !== 'MALFORMED_OUTPUT' || !first.repairable || definition.maxRepairAttempts === 0 || ctx.signal.aborted) {
    return { result: first, usage: first.usage, repaired: false };
  }

  const repairMessages: ModelMessage[] = [
    ...messages,
    { role: 'assistant', content: [{ type: 'text', text: first.repairable.rawOutput.slice(0, REPAIR_RAW_MAX_CHARS) }] },
    { role: 'user', content: [{ type: 'text', text: REPAIR_INSTRUCTION.replace('{issue}', first.repairable.issue.slice(0, 300)) }] },
  ];
  if (estimateRequestTokens(repairMessages, definition.maxOutputTokens) > AI_BUDGETS.maxRequestTokens + REPAIR_TOKEN_ALLOWANCE) {
    return { result: first, usage: first.usage, repaired: false };
  }
  const second = await generateWithDeadline(provider, { ...base, messages: repairMessages });
  return { result: second, usage: addUsage(first.usage, second.usage), repaired: second.ok };
}

/**
 * POST /api/ai — the only route that reaches a model. It accepts an allowed
 * operation with bounded, validated input; it is not a general AI proxy. The
 * gateway is stateless: nothing from the request is stored or logged.
 */
export function aiRoute({ config, configIssues, provider, now }: AppDeps) {
  const route = new Hono<GatewayEnv>();
  const limiter = new FixedWindowRateLimiter(config.rateLimitPerMinute, 60_000, now);

  route.post(
    '/',
    async (c, next) => {
      const contentType = c.req.header('content-type') ?? '';
      if (!/^application\/json(;|$)/i.test(contentType)) {
        return errorResponse(c, gatewayError('INVALID_REQUEST', 'Requests must be sent as application/json.'));
      }
      const decision = limiter.check(c.req.header('origin') ?? 'local');
      c.header('X-RateLimit-Limit', String(config.rateLimitPerMinute));
      c.header('X-RateLimit-Remaining', String(decision.remaining));
      if (!decision.allowed) {
        return errorResponse(c, {
          code: 'RATE_LIMITED',
          message: 'Too many AI requests. Please wait a moment before trying again.',
          retryable: true,
          retryAfterMs: decision.retryAfterMs,
        });
      }
      return next();
    },
    bodyLimit({
      maxSize: config.maxBodyBytes,
      onError: (c) => errorResponse(c as never, gatewayError('PAYLOAD_TOO_LARGE', `Request body exceeds ${config.maxBodyBytes} bytes.`)),
    }),
    async (c) => {
      const started = performance.now();
      let body: unknown;
      try {
        body = await c.req.json();
      } catch {
        return errorResponse(c, gatewayError('INVALID_REQUEST', 'Request body is not valid JSON.'));
      }

      const envelope = AiRequestEnvelopeSchema.safeParse(body);
      if (!envelope.success) {
        return errorResponse(c, gatewayError('INVALID_REQUEST', 'Request must include a UUID requestId and an operation.'));
      }
      const { requestId, operation } = envelope.data;
      if (!isAllowedOperation(operation)) {
        return errorResponse(c, gatewayError('UNSUPPORTED_OPERATION', 'This operation is not supported.'), requestId);
      }
      c.set('operation', operation);
      c.set('provider', provider.id);

      const definition = OPERATIONS[operation];
      const parsed = requestSchemaFor(operation).safeParse(body);
      if (!parsed.success) {
        const paths = parsed.error.issues.slice(0, 5).map((issue) => issue.path.join('.') || '(root)');
        return errorResponse(c, gatewayError('INVALID_REQUEST', `Invalid request at: ${[...new Set(paths)].join(', ')}.`), requestId);
      }
      const request = parsed.data as { input: unknown; params?: { simulate?: MockSimulation } };

      if (JSON.stringify(request.input).length > definition.maxInputChars) {
        return errorResponse(c, gatewayError('PAYLOAD_TOO_LARGE', `Input for ${operation} exceeds ${definition.maxInputChars} characters.`), requestId);
      }
      const simulate = request.params?.simulate;
      if (simulate && provider.id !== 'mock') {
        return errorResponse(c, gatewayError('INVALID_REQUEST', 'Failure simulation is only available in mock mode.'), requestId);
      }
      if (!provider.configured || configIssues.length > 0) {
        return errorResponse(c, providerErrors.notConfigured(), requestId, { provider: provider.id, mock: provider.id === 'mock' });
      }

      const model = modelFor(config, definition.modelTier);
      const meta = { provider: provider.id, model, mock: provider.id === 'mock' };
      const capabilities = provider.capabilities(model);
      for (const capability of definition.requiredCapabilities) {
        if (!capabilities[capability]) return errorResponse(c, providerErrors.unsupportedCapability(capability, model), requestId, meta);
      }
      const estimated = estimateRequestTokens(definition.buildMessages(request.input), definition.maxOutputTokens);
      if (estimated > AI_BUDGETS.maxRequestTokens) {
        return errorResponse(
          c,
          gatewayError('PAYLOAD_TOO_LARGE', `Request is estimated at ${estimated} tokens, above the ${AI_BUDGETS.maxRequestTokens}-token per-request budget.`),
          requestId,
          meta,
        );
      }

      const timeoutMs = Math.min(definition.timeoutMs, config.requestTimeoutMs);
      const signal = AbortSignal.any([AbortSignal.timeout(timeoutMs), c.req.raw.signal]);
      const { result, usage, repaired } = await runWithRepair(provider, definition, request.input, {
        requestId,
        operation,
        model,
        signal,
        ...(simulate ? { simulate } : {}),
      });

      const failureMeta = { ...meta, ...(usage ? { usage } : {}), ...(result.rateLimit ? { rateLimit: result.rateLimit } : {}) };
      if (!result.ok) {
        if (config.debugRawOutput && result.repairable && result.error.code === 'MALFORMED_OUTPUT') {
          c.set('errorCode', result.error.code);
          c.header('Cache-Control', 'no-store');
          return c.json(
            {
              ok: false,
              requestId,
              error: result.error,
              meta: failureMeta,
              debug: { rawOutput: result.repairable.rawOutput.slice(0, 12_000), issue: result.repairable.issue.slice(0, 500) },
            },
            502,
          );
        }
        return errorResponse(c, result.error, requestId, failureMeta);
      }

      const refined = definition.refine ? definition.refine(result.output, request.input) : { output: result.output, warnings: [] };
      if ('error' in refined) return errorResponse(c, providerErrors.malformed(refined.error), requestId, failureMeta);

      const response: AiSuccessResponse = {
        ok: true,
        requestId,
        operation,
        output: refined.output,
        meta: {
          ...meta,
          promptVersion: operationPromptVersion(operation),
          ...(usage ? { usage } : {}),
          repaired,
          ...(result.rateLimit ? { rateLimit: result.rateLimit } : {}),
          warnings: [...result.warnings, ...refined.warnings].slice(0, 100),
          durationMs: Math.round(performance.now() - started),
        },
      };
      c.header('Cache-Control', 'no-store');
      return c.json(response);
    },
  );

  return route;
}
