import type { ProviderError, RateLimitSnapshot } from '@study-coach/core';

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

/** Parses Groq/OpenAI-style durations such as "7.66s", "2m59.56s", "705ms" or "1h2m". */
export function parseDurationMs(value: string | null | undefined): number | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  if (/^\d+(\.\d+)?$/.test(trimmed)) return Math.round(Number(trimmed) * 1000);
  const pattern = /(\d+(?:\.\d+)?)(ms|h|m|s)/g;
  let total = 0;
  let matched = '';
  for (const match of trimmed.matchAll(pattern)) {
    const amount = Number(match[1]);
    const unit = match[2];
    total += unit === 'h' ? amount * 3_600_000 : unit === 'm' ? amount * 60_000 : unit === 's' ? amount * 1000 : amount;
    matched += match[0];
  }
  return matched === trimmed ? Math.round(total) : undefined;
}

/** Reads x-ratelimit-* headers into a snapshot. Returns undefined when none are present. */
export function parseRateLimitHeaders(headers: Headers | undefined): RateLimitSnapshot | undefined {
  if (!headers) return undefined;
  const int = (name: string) => {
    const raw = headers.get(name);
    return raw && /^\d+$/.test(raw) ? Number(raw) : undefined;
  };
  const snapshot: RateLimitSnapshot = {};
  const assign = <K extends keyof RateLimitSnapshot>(key: K, value: RateLimitSnapshot[K] | undefined) => {
    if (value !== undefined) snapshot[key] = value;
  };
  assign('limitRequests', int('x-ratelimit-limit-requests'));
  assign('remainingRequests', int('x-ratelimit-remaining-requests'));
  assign('resetRequestsMs', parseDurationMs(headers.get('x-ratelimit-reset-requests')));
  assign('limitTokens', int('x-ratelimit-limit-tokens'));
  assign('remainingTokens', int('x-ratelimit-remaining-tokens'));
  assign('resetTokensMs', parseDurationMs(headers.get('x-ratelimit-reset-tokens')));
  return Object.keys(snapshot).length > 0 ? snapshot : undefined;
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
