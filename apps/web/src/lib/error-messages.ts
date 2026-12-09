import type { ClientError, ClientErrorCode } from '../providers/gateway-client';

export interface FriendlyError {
  title: string;
  detail: string;
}

const MESSAGES: Partial<Record<ClientErrorCode, FriendlyError>> = {
  NETWORK_ERROR: {
    title: 'The local AI gateway is not reachable',
    detail: 'Start it with "pnpm dev" (or "pnpm start" after a build). Your saved data is unaffected.',
  },
  CLIENT_TIMEOUT: { title: 'The gateway took too long to respond', detail: 'Try again in a moment.' },
  TIMEOUT: { title: 'The AI provider took too long to respond', detail: 'Nothing was lost. Try again in a moment.' },
  RATE_LIMITED: { title: 'Too many requests right now', detail: 'The AI provider is limiting requests.' },
  MALFORMED_OUTPUT: {
    title: 'The AI returned an unusable answer',
    detail: 'Its output did not match the expected format, so it was discarded rather than shown.',
  },
  PROVIDER_NOT_CONFIGURED: {
    title: 'The AI provider is not configured',
    detail: 'Add the provider API key to .env.local on the gateway (never in the browser) and restart it.',
  },
  PROVIDER_AUTH_FAILED: { title: 'The AI provider rejected the API key', detail: 'Check the key in the gateway environment.' },
  PROVIDER_UNAVAILABLE: { title: 'The AI provider is unavailable', detail: 'This is usually temporary. Try again later.' },
  PROVIDER_ERROR: { title: 'The AI provider returned an error', detail: 'Try again later.' },
  FORBIDDEN_ORIGIN: { title: 'The gateway refused this page', detail: 'Open the app from its local address (http://127.0.0.1:5173).' },
  INVALID_RESPONSE: { title: 'Unexpected response from the gateway', detail: 'The gateway and app versions may not match.' },
};

export function describeClientError(error: ClientError): FriendlyError {
  const known = MESSAGES[error.code];
  const base = known ?? { title: 'The request failed', detail: error.message };
  if (error.code === 'RATE_LIMITED' && error.retryAfterMs !== undefined) {
    return { ...base, detail: `${base.detail} Try again in about ${Math.max(1, Math.ceil(error.retryAfterMs / 1000))} seconds.` };
  }
  return base;
}
