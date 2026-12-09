import { describe, expect, it } from 'vitest';
import { DiagnosticOutputSchema, type ModelRequest, type MockSimulation } from '@study-coach/core';
import { SYNTHETIC_TUTOR_TURN } from '@study-coach/fixtures/economics';
import { toProviderJsonSchema } from '../operations';
import { MOCK_MODEL_ID, MOCK_RATE_LIMIT_RETRY_AFTER_MS, MockProvider } from './mock';
import { parseRetryAfterMs } from './errors';

function request(overrides: Partial<ModelRequest<unknown>> = {}, simulate?: MockSimulation): ModelRequest<unknown> {
  return {
    requestId: 'r1',
    operation: 'diagnostic.ping',
    model: MOCK_MODEL_ID,
    messages: [{ role: 'user', content: [{ type: 'text', text: 'synthetic probe' }] }],
    output: { kind: 'json', schemaName: 'x', schema: DiagnosticOutputSchema, jsonSchema: toProviderJsonSchema(DiagnosticOutputSchema) },
    maxOutputTokens: 100,
    signal: new AbortController().signal,
    ...(simulate ? { mock: { simulate } } : {}),
    ...overrides,
  };
}

describe('MockProvider', () => {
  const provider = new MockProvider();

  it('works without credentials and returns deterministic, validated synthetic output', async () => {
    expect(provider.configured).toBe(true);
    const a = await provider.generate(request());
    const b = await provider.generate(request());
    expect(a).toEqual(b);
    expect(a).toMatchObject({ ok: true, providerId: 'mock', model: MOCK_MODEL_ID, requestId: 'r1', output: SYNTHETIC_TUTOR_TURN });
    expect(a.warnings.join(' ')).toMatch(/synthetic/i);
    expect(a.usage?.totalTokens).toBeGreaterThan(0);
  });

  it('simulates malformed output through the same validation path as real providers', async () => {
    const result = await provider.generate(request({}, 'malformed_output'));
    expect(result).toMatchObject({ ok: false, error: { code: 'MALFORMED_OUTPUT', retryable: true } });
  });

  it('rejects output that parses but violates the schema', async () => {
    const custom = new MockProvider({ outputs: { 'diagnostic.ping': { isSyntheticContent: true, message: 'missing tutorTurn' } } });
    const result = await custom.generate(request());
    expect(result).toMatchObject({ ok: false, error: { code: 'MALFORMED_OUTPUT' } });
    if (!result.ok) expect(result.error.message).toContain('tutorTurn');
  });

  it('simulates rate limits with retry timing', async () => {
    expect(await provider.generate(request({}, 'rate_limited'))).toMatchObject({
      ok: false,
      error: { code: 'RATE_LIMITED', retryable: true, retryAfterMs: MOCK_RATE_LIMIT_RETRY_AFTER_MS },
    });
  });

  it('simulates provider outages', async () => {
    expect(await provider.generate(request({}, 'provider_error'))).toMatchObject({
      ok: false,
      error: { code: 'PROVIDER_UNAVAILABLE', retryable: true },
    });
  });

  it('simulates a hung provider that resolves as TIMEOUT when the deadline passes', async () => {
    const started = Date.now();
    const result = await provider.generate(request({ signal: AbortSignal.timeout(30) }, 'timeout'));
    expect(result).toMatchObject({ ok: false, error: { code: 'TIMEOUT' } });
    expect(Date.now() - started).toBeLessThan(1_000);
  });

  it('distinguishes client cancellation from timeouts, including during latency', async () => {
    const slow = new MockProvider({ latencyMs: 5_000 });
    const controller = new AbortController();
    const pending = slow.generate(request({ signal: controller.signal }));
    controller.abort();
    expect(await pending).toMatchObject({ ok: false, error: { code: 'CANCELLED' } });
  });

  it('returns an explicit typed error for unsupported vision input', async () => {
    const result = await provider.generate(
      request({ messages: [{ role: 'user', content: [{ type: 'image', mimeType: 'image/png', dataBase64: 'AAAA' }] }] }),
    );
    expect(result).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED_CAPABILITY', capability: 'vision' } });
  });
});

describe('parseRetryAfterMs', () => {
  it('reads seconds, milliseconds and HTTP dates', () => {
    expect(parseRetryAfterMs(new Headers({ 'retry-after': '7' }))).toBe(7_000);
    expect(parseRetryAfterMs(new Headers({ 'retry-after-ms': '1500', 'retry-after': '7' }))).toBe(1_500);
    const now = Date.parse('2026-12-09T10:00:00Z');
    expect(parseRetryAfterMs(new Headers({ 'retry-after': 'Wed, 09 Dec 2026 10:00:30 GMT' }), now)).toBe(30_000);
    expect(parseRetryAfterMs(new Headers({ 'retry-after': 'soon' }))).toBeUndefined();
    expect(parseRetryAfterMs(undefined)).toBeUndefined();
  });
});
