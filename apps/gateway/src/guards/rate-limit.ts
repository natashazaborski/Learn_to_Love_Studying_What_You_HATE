/**
 * Bounded fixed-window rate limiter. In-memory, so it is only meaningful for a
 * single local process; a public deployment needs a shared quota store
 * (master plan §13.2). The number of tracked keys is capped to bound memory.
 */
export interface RateLimitDecision {
  allowed: boolean;
  remaining: number;
  retryAfterMs: number;
}

export class FixedWindowRateLimiter {
  private readonly windows = new Map<string, { start: number; count: number }>();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number = 60_000,
    private readonly now: () => number = Date.now,
    private readonly maxKeys: number = 1_000,
  ) {}

  check(key: string): RateLimitDecision {
    const now = this.now();
    let window = this.windows.get(key);
    if (!window || now - window.start >= this.windowMs) {
      if (!window && this.windows.size >= this.maxKeys) this.evictExpired(now);
      window = { start: now, count: 0 };
      this.windows.set(key, window);
    }
    const retryAfterMs = Math.max(0, window.start + this.windowMs - now);
    if (window.count >= this.limit) return { allowed: false, remaining: 0, retryAfterMs };
    window.count += 1;
    return { allowed: true, remaining: this.limit - window.count, retryAfterMs };
  }

  private evictExpired(now: number): void {
    for (const [key, window] of this.windows) {
      if (now - window.start >= this.windowMs) this.windows.delete(key);
    }
    // Still full: drop the oldest entry rather than grow without bound.
    if (this.windows.size >= this.maxKeys) {
      const oldest = this.windows.keys().next().value;
      if (oldest !== undefined) this.windows.delete(oldest);
    }
  }
}
