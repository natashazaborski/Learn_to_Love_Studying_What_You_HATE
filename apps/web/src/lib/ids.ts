import { sha256Hex } from './crypto';

/**
 * Deterministic UUID (v4-shaped) derived from a seed. Used for records that
 * must have the same id when regenerated (chunks, extraction candidates,
 * objectives), so retries and reprocessing never create duplicates.
 */
export async function deterministicUuid(seed: string): Promise<string> {
  const h = await sha256Hex(seed);
  const variant = ((parseInt(h[16]!, 16) & 0x3) | 0x8).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-${variant}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
