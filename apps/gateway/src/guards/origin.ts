import { isLoopbackHost } from '../config/env';

export type OriginCheck = { ok: true } | { ok: false; reason: string };

/**
 * Protects the loopback gateway from drive-by requests by other websites and
 * from DNS-rebinding attacks.
 *
 *  - Host must be a loopback name (defeats DNS rebinding, where a hostile
 *    domain resolves to 127.0.0.1 but the browser still sends its own Host).
 *  - Origin, when present, must be an allowed local frontend origin.
 *  - Sec-Fetch-Site "cross-site" is rejected outright.
 *
 * Requests without an Origin header come from non-browser local processes,
 * which already have local access; browsers always send Origin on POST.
 */
export function checkRequestOrigin(
  headers: { host: string | undefined; origin: string | undefined; secFetchSite: string | undefined },
  allowedOrigins: readonly string[],
  allowNonLoopback: boolean,
): OriginCheck {
  if (!allowNonLoopback) {
    const hostname = parseHostname(headers.host);
    if (!hostname || !isLoopbackHost(hostname)) {
      return { ok: false, reason: 'Requests must be addressed to the local gateway.' };
    }
  }
  if (headers.secFetchSite === 'cross-site') {
    return { ok: false, reason: 'Cross-site requests are not allowed.' };
  }
  if (headers.origin !== undefined && !allowedOrigins.includes(headers.origin)) {
    return { ok: false, reason: 'This origin is not allowed to use the gateway.' };
  }
  return { ok: true };
}

function parseHostname(host: string | undefined): string | null {
  if (!host) return null;
  try {
    return new URL(`http://${host}`).hostname;
  } catch {
    return null;
  }
}
