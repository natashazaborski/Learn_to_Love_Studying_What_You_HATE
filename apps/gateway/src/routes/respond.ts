import type { Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { AiErrorResponse, ProviderError, ProviderErrorCode, ProviderId } from '@study-coach/core';
import type { GatewayEnv } from '../types';

export const HTTP_STATUS_BY_CODE: Record<ProviderErrorCode, ContentfulStatusCode> = {
  INVALID_REQUEST: 400,
  UNSUPPORTED_OPERATION: 400,
  UNSUPPORTED_CAPABILITY: 422,
  PAYLOAD_TOO_LARGE: 413,
  FORBIDDEN_ORIGIN: 403,
  RATE_LIMITED: 429,
  PROVIDER_NOT_CONFIGURED: 503,
  PROVIDER_AUTH_FAILED: 502,
  PROVIDER_UNAVAILABLE: 503,
  PROVIDER_ERROR: 502,
  MALFORMED_OUTPUT: 502,
  TIMEOUT: 504,
  CANCELLED: 408,
  CONSENT_REQUIRED: 403,
  INTERNAL_ERROR: 500,
};

export function errorResponse(
  c: Context<GatewayEnv>,
  error: ProviderError,
  requestId: string | null = null,
  meta?: { provider?: ProviderId; model?: string; mock?: boolean },
  status: ContentfulStatusCode = HTTP_STATUS_BY_CODE[error.code],
) {
  c.set('errorCode', error.code);
  c.header('Cache-Control', 'no-store');
  if (error.code === 'RATE_LIMITED' && error.retryAfterMs !== undefined) {
    c.header('Retry-After', String(Math.ceil(error.retryAfterMs / 1000)));
  }
  const body: AiErrorResponse = { ok: false, requestId, error, ...(meta ? { meta } : {}) };
  return c.json(body, status);
}

export const gatewayError = (
  code: Exclude<ProviderErrorCode, 'RATE_LIMITED' | 'UNSUPPORTED_CAPABILITY'>,
  message: string,
  retryable = false,
): ProviderError => ({ code, message, retryable });
