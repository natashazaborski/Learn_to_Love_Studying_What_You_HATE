/** UUID for local record and workspace identifiers. Not a fingerprint and not an auth token. */
export function newId(): string {
  if (typeof crypto === 'undefined' || typeof crypto.randomUUID !== 'function') {
    throw new Error('Secure random identifiers are unavailable. Open the app over localhost or HTTPS.');
  }
  return crypto.randomUUID();
}

export async function sha256Hex(data: ArrayBuffer | string): Promise<string> {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(data);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export const nowIso = (): string => new Date().toISOString();
