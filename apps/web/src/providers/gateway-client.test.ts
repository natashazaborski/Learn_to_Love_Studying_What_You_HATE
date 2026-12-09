import { describe, expect, it, vi } from 'vitest';
import { SYNTHETIC_TUTOR_TURN } from '@study-coach/fixtures';
import { describeClientError } from '../lib/error-messages';
import { fetchGatewayHealth, runDiagnostic } from './gateway-client';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const health = {
  status: 'ok',
  version: '0.1.0',
  contractVersion: 1,
  provider: 'mock',
  mockMode: true,
  configured: true,
  configurationIssues: [],
  models: { text: 'mock/synthetic-v1', fast: 'mock/synthetic-v1' },
  operations: ['diagnostic.ping'],
  routing: { 'diagnostic.ping': { model: 'mock/synthetic-v1', promptVersion: 'base-policy@1.0.0', tier: 'fast' } },
};

describe('gateway client', () => {
  it('parses a valid health response', async () => {
    const result = await fetchGatewayHealth({ fetchImpl: async () => json(health) });
    expect(result).toEqual({ ok: true, data: health });
  });

  it('reports NETWORK_ERROR when the gateway is down, including proxy error pages', async () => {
    const refused = await fetchGatewayHealth({ fetchImpl: async () => Promise.reject(new TypeError('fetch failed')) });
    expect(refused).toMatchObject({ ok: false, error: { code: 'NETWORK_ERROR' } });
    const proxyPage = await fetchGatewayHealth({
      fetchImpl: async () => new Response('<html>502 Bad Gateway</html>', { status: 502, headers: { 'Content-Type': 'text/html' } }),
    });
    expect(proxyPage).toMatchObject({ ok: false, error: { code: 'NETWORK_ERROR', httpStatus: 502 } });
  });

  it('rejects responses that do not match the contract', async () => {
    const result = await fetchGatewayHealth({ fetchImpl: async () => json({ status: 'ok', apiKey: 'leak' }) });
    expect(result).toMatchObject({ ok: false, error: { code: 'INVALID_RESPONSE' } });
  });

  it('times out on a hung gateway', async () => {
    const hang: typeof fetch = (_input, init) =>
      new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))));
    const result = await fetchGatewayHealth({ fetchImpl: hang, timeoutMs: 20 });
    expect(result).toMatchObject({ ok: false, error: { code: 'CLIENT_TIMEOUT' } });
  });

  it('sends only the fixed diagnostic probe and no student content', async () => {
    const fetchImpl = vi.fn(async () =>
      json({
        ok: true,
        requestId: '00000000-0000-4000-8000-000000000001',
        operation: 'diagnostic.ping',
        output: SYNTHETIC_TUTOR_TURN,
        meta: { provider: 'mock', model: 'mock/synthetic-v1', mock: true, promptVersion: 'p@1', repaired: false, warnings: [], durationMs: 1 },
      }),
    );
    const result = await runDiagnostic({ fetchImpl });
    expect(result.ok).toBe(true);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/ai');
    const body = JSON.parse(String(init.body));
    expect(Object.keys(body).sort()).toEqual(['input', 'operation', 'requestId', 'schemaVersion']);
    expect(body.input).toEqual({ probe: 'connection-test' });
  });

  it('surfaces normalized gateway errors with retry timing', async () => {
    const result = await runDiagnostic({
      simulate: 'rate_limited',
      fetchImpl: async () =>
        json(
          { ok: false, requestId: null, error: { code: 'RATE_LIMITED', message: 'Slow down', retryable: true, retryAfterMs: 20_000 } },
          429,
        ),
    });
    expect(result).toEqual({
      ok: false,
      error: { code: 'RATE_LIMITED', message: 'Slow down', retryable: true, retryAfterMs: 20_000, httpStatus: 429 },
    });
    if (!result.ok) expect(describeClientError(result.error).detail).toContain('20 seconds');
  });
});
