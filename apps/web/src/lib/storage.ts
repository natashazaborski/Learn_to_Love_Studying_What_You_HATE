/**
 * Browser storage status helpers. Persistence is best-effort: the browser may
 * deny the request and may still evict data under storage pressure or when
 * the user clears site data.
 */

export interface StorageStatus {
  estimateSupported: boolean;
  usageBytes: number | null;
  quotaBytes: number | null;
  persistenceSupported: boolean;
  persisted: boolean | null;
}

export async function getStorageStatus(): Promise<StorageStatus> {
  const storage = typeof navigator !== 'undefined' ? navigator.storage : undefined;
  const estimateSupported = typeof storage?.estimate === 'function';
  const persistenceSupported = typeof storage?.persist === 'function' && typeof storage?.persisted === 'function';
  let usageBytes: number | null = null;
  let quotaBytes: number | null = null;
  let persisted: boolean | null = null;
  if (estimateSupported) {
    try {
      const estimate = await storage!.estimate();
      usageBytes = estimate.usage ?? null;
      quotaBytes = estimate.quota ?? null;
    } catch {
      /* Some privacy modes throw; report as unknown. */
    }
  }
  if (persistenceSupported) {
    try {
      persisted = await storage!.persisted();
    } catch {
      persisted = null;
    }
  }
  return { estimateSupported, usageBytes, quotaBytes, persistenceSupported, persisted };
}

/** Requests persistent storage. Returns null when unsupported. */
export async function requestPersistentStorage(): Promise<boolean | null> {
  if (typeof navigator === 'undefined' || typeof navigator.storage?.persist !== 'function') return null;
  try {
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}

export function formatBytes(bytes: number | null): string {
  if (bytes === null) return 'Unknown';
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(value < 10 ? 1 : 0)} ${units[unit]}`;
}
