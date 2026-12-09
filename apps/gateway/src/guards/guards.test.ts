import { describe, expect, it } from 'vitest';
import { checkRequestOrigin } from './origin';
import { FixedWindowRateLimiter } from './rate-limit';

describe('FixedWindowRateLimiter', () => {
  it('allows up to the limit per window and resets afterwards', () => {
    let now = 0;
    const limiter = new FixedWindowRateLimiter(2, 1_000, () => now);
    expect(limiter.check('a')).toMatchObject({ allowed: true, remaining: 1 });
    expect(limiter.check('a')).toMatchObject({ allowed: true, remaining: 0 });
    expect(limiter.check('a')).toMatchObject({ allowed: false, retryAfterMs: 1_000 });
    expect(limiter.check('b').allowed).toBe(true);
    now = 1_000;
    expect(limiter.check('a').allowed).toBe(true);
  });

  it('bounds memory by evicting old keys', () => {
    let now = 0;
    const limiter = new FixedWindowRateLimiter(1, 1_000, () => now, 3);
    for (const key of ['a', 'b', 'c']) limiter.check(key);
    now = 10;
    limiter.check('d'); // evicts the oldest instead of growing
    expect(limiter.check('a').allowed).toBe(true);
  });
});

describe('checkRequestOrigin', () => {
  const allowed = ['http://127.0.0.1:5173'];
  const check = (headers: Partial<Record<'host' | 'origin' | 'secFetchSite', string>>, allowNonLoopback = false) =>
    checkRequestOrigin({ host: undefined, origin: undefined, secFetchSite: undefined, ...headers }, allowed, allowNonLoopback);

  it('accepts loopback hosts with allowed or absent origins', () => {
    expect(check({ host: '127.0.0.1:3001', origin: 'http://127.0.0.1:5173' }).ok).toBe(true);
    expect(check({ host: 'localhost:3001' }).ok).toBe(true);
    expect(check({ host: '[::1]:3001' }).ok).toBe(true);
  });

  it('rejects foreign hosts, origins and cross-site fetches', () => {
    expect(check({ host: 'attacker.example' }).ok).toBe(false);
    expect(check({}).ok).toBe(false);
    expect(check({ host: '127.0.0.1:3001', origin: 'http://localhost:9999' }).ok).toBe(false);
    expect(check({ host: '127.0.0.1:3001', origin: 'null' }).ok).toBe(false);
    expect(check({ host: '127.0.0.1:3001', secFetchSite: 'cross-site' }).ok).toBe(false);
  });

  it('allows non-loopback hosts only when explicitly configured', () => {
    expect(check({ host: 'studycoach.internal' }, true).ok).toBe(true);
  });
});
