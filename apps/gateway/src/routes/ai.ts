import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { AiRequestEnvelopeSchema, type AiSuccessResponse, type ModelResult } from '@study-coach/core';
import { modelFor } from '../adapters';
import { abortError, providerErrors } from '../adapters/errors';
import type { AppDeps } from '../app';
import { FixedWindowRateLimiter } from '../guards/rate-limit';
import { OPERATIONS, isAllowedOperation, toProviderJsonSchema } from '../operations';
import type { GatewayEnv } from '../types';
import { errorResponse, gatewayError } from './respond';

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
      onError: (c) =>
        errorResponse(c as never, gatewayError('PAYLOAD_TOO_LARGE', `Request body exceeds ${config.maxBodyBytes} bytes.`)),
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
      const parsed = definition.requestSchema.safeParse(body);
      if (!parsed.success) {
        const paths = parsed.error.issues.slice(0, 5).map((issue) => issue.path.join('.') || '(root)');
        return errorResponse(c, gatewayError('INVALID_REQUEST', `Invalid request at: ${paths.join(', ')}.`), requestId);
      }
      const request = parsed.data as { params?: { simulate?: 'success' | 'malformed_output' | 'rate_limited' | 'timeout' | 'provider_error' } };

      const simulate = request.params?.simulate;
      if (simulate && provider.id !== 'mock') {
        return errorResponse(c, gatewayError('INVALID_REQUEST', 'Failure simulation is only available in mock mode.'), requestId);
      }
      if (!provider.configured || configIssues.length > 0) {
        return errorResponse(c, providerErrors.notConfigured(), requestId, { provider: provider.id, mock: provider.id === 'mock' });
      }

      const model = modelFor(config, definition.modelTier);
      const meta = { provider: provider.id, model, mock: provider.id === 'mock' };
      const signal = AbortSignal.any([AbortSignal.timeout(config.requestTimeoutMs), c.req.raw.signal]);

      const generation = provider.generate({
        requestId,
        operation,
        model,
        messages: definition.buildMessages(parsed.data),
        output: {
          kind: 'json',
          schemaName: definition.schemaName,
          schema: definition.outputSchema,
          jsonSchema: toProviderJsonSchema(definition.outputSchema),
        },
        maxOutputTokens: definition.maxOutputTokens,
        temperature: 0.2,
        signal,
        ...(simulate ? { mock: { simulate } } : {}),
      });

      // Defence in depth: answer on timeout even if an adapter ignores its signal.
      const result: ModelResult<unknown> = await Promise.race([
        generation,
        new Promise<ModelResult<unknown>>((resolve) => {
          const onAbort = () => resolve({ ok: false, error: abortError(signal), providerId: provider.id, model, requestId, warnings: [] });
          if (signal.aborted) onAbort();
          else signal.addEventListener('abort', onAbort, { once: true });
        }),
      ]);

      if (!result.ok) return errorResponse(c, result.error, requestId, meta);

      const failure = definition.verifyOutput?.(result.output, parsed.data) ?? null;
      if (failure) return errorResponse(c, providerErrors.malformed(failure), requestId, meta);

      const response: AiSuccessResponse = {
        ok: true,
        requestId,
        operation,
        output: result.output as AiSuccessResponse['output'],
        meta: {
          ...meta,
          ...(result.usage ? { usage: result.usage } : {}),
          warnings: result.warnings,
          durationMs: Math.round(performance.now() - started),
        },
      };
      c.header('Cache-Control', 'no-store');
      return c.json(response);
    },
  );

  return route;
}
