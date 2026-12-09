import type { ProviderError } from '@study-coach/core';

/** Constructors for normalized, user-presentable provider errors. Messages never include secrets or content. */
export const providerErrors = {
  notConfigured: (): ProviderError => ({
    code: 'PROVIDER_NOT_CONFIGURED',
    message: 'The AI provider is not configured. Add the required credentials to the gateway environment.',
    retryable: false,
  }),
  authFailed: (): ProviderError => ({
    code: 'PROVIDER_AUTH_FAILED',
    message: 'The AI provider rejected the configured credentials. Check the API key in the gateway environment.',
    retryable: false,
  }),
  rateLimited: (retryAfterMs?: number): ProviderError => ({
    code: 'RATE_LIMITED',
    message: 'The AI provider is rate limiting requests. Please wait before trying again.',
    retryable: true,
    ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
  }),
  timeout: (): ProviderError => ({
    code: 'TIMEOUT',
    message: 'The AI provider did not respond in time.',
    retryable: true,
  }),
  cancelled: (): ProviderError => ({
    code: 'CANCELLED',
    message: 'The request was cancelled.',
    retryable: true,
  }),
  unavailable: (): ProviderError => ({
    code: 'PROVIDER_UNAVAILABLE',
    message: 'The AI provider is temporarily unavailable.',
    retryable: true,
  }),
  providerError: (message = 'The AI provider returned an error.'): ProviderError => ({
    code: 'PROVIDER_ERROR',
    message,
    retryable: false,
  }),
  malformed: (message = 'The AI provider returned output that did not match the expected format.'): ProviderError => ({
    code: 'MALFORMED_OUTPUT',
    message,
    retryable: true,
  }),
  unsupportedCapability: (capability: 'text' | 'structuredJson' | 'vision', model: string): ProviderError => ({
    code: 'UNSUPPORTED_CAPABILITY',
    capability,
    message: `The configured model "${model}" does not support ${capability === 'structuredJson' ? 'structured JSON output' : capability} requests.`,
    retryable: false,
  }),
  internal: (): ProviderError => ({
    code: 'INTERNAL_ERROR',
    message: 'An unexpected gateway error occurred.',
    retryable: false,
  }),
};

/** Distinguishes our timeout from a client cancellation on an aborted signal. */
export function abortError(signal: AbortSignal): ProviderError {
  const reason: unknown = signal.reason;
  const isTimeout = reason instanceof Error && reason.name === 'TimeoutError';
  return isTimeout ? providerErrors.timeout() : providerErrors.cancelled();
}

/** Parses Retry-After (seconds or HTTP date) and retry-after-ms headers. */
export function parseRetryAfterMs(headers: Headers | undefined, now: number = Date.now()): number | undefined {
  if (!headers) return undefined;
  const ms = headers.get('retry-after-ms');
  if (ms && /^\d+(\.\d+)?$/.test(ms)) return Math.round(Number(ms));
  const value = headers.get('retry-after');
  if (!value) return undefined;
  if (/^\d+(\.\d+)?$/.test(value)) return Math.round(Number(value) * 1000);
  const date = Date.parse(value);
  return Number.isNaN(date) ? undefined : Math.max(0, date - now);
}
