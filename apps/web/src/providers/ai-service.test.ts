import { describe, expect, it, vi } from 'vitest';
import { updateSettings } from '../db';
import { openWorkspace } from '../test/helpers';
import { AiService, RatePacer } from './ai-service';

const health = (mockMode: boolean) => ({
  status: 'ok',
  version: '0.2.0',
  contractVersion: 1,
  provider: mockMode ? 'mock' : 'groq',
  mockMode,
  configured: true,
  configurationIssues: [],
  models: { text: 'm-text', fast: 'm-fast' },
  operations: ['document.classify'],
  routing: { 'document.classify': { model: 'm-fast', promptVersion: 'p@1', tier: 'fast' } },
});

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function fakeGateway(mockMode: boolean, onAi?: () => Response) {
  const fetchImpl = vi.fn(async (url: RequestInfo | URL) => {
    if (String(url).endsWith('/api/health')) return json(health(mockMode));
    return (
      onAi?.() ??
      json({
        ok: true,
        requestId: crypto.randomUUID(),
        operation: 'document.classify',
        output: { kind: 'quiz', confidence: 'high', reason: 'r' },
        meta: { provider: mockMode ? 'mock' : 'groq', model: 'm-fast', mock: mockMode, promptVersion: 'p@1', repaired: false, warnings: [], durationMs: 5, usage: { promptTokens: 100, completionTokens: 20, totalTokens: 120 } },
      })
    );
  });
  return fetchImpl;
}

const input = { fileName: 'quiz-1.pdf', format: 'pdf' as const, headings: [], excerpt: 'Question 1' };

describe('AiService', () => {
  it('refuses to contact a live provider until the student allows it', async () => {
    const { db, workspace } = await openWorkspace();
    const fetchImpl = fakeGateway(false);
    const ai = new AiService(db, workspace.id, { fetchImpl: fetchImpl as unknown as typeof fetch });
    const denied = await ai.call('document.classify', input);
    expect(denied).toMatchObject({ ok: false, error: { code: 'CONSENT_REQUIRED' } });
    expect(fetchImpl.mock.calls.filter(([u]) => String(u).endsWith('/api/ai'))).toHaveLength(0);

    await updateSettings(db, workspace.id, { cloudProcessingAcknowledgedAt: new Date().toISOString() });
    expect(await ai.call('document.classify', input)).toMatchObject({ ok: true, output: { kind: 'quiz' }, cached: false });
  });

  it('caches by content and serves repeats locally, recording them as cached', async () => {
    const { db, workspace } = await openWorkspace();
    const fetchImpl = fakeGateway(true);
    const ai = new AiService(db, workspace.id, { fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(await ai.call('document.classify', input)).toMatchObject({ ok: true, cached: false });
    expect(await ai.call('document.classify', input)).toMatchObject({ ok: true, cached: true });
    expect(await ai.call('document.classify', { ...input, excerpt: 'Changed text' })).toMatchObject({ ok: true, cached: false });
    expect(fetchImpl.mock.calls.filter(([u]) => String(u).endsWith('/api/ai'))).toHaveLength(2);
    const usage = await db.modelUsage.toArray();
    expect(usage[0]).toMatchObject({ requests: 2, cachedResults: 1, totalTokens: 240 });
  });

  it('stops before exceeding the local daily token budget', async () => {
    const { db, workspace } = await openWorkspace();
    await updateSettings(db, workspace.id, { cloudProcessingAcknowledgedAt: new Date().toISOString(), aiBudget: { dailyTokenBudget: 1_000, maxRequestsPerMinute: 20, maxConcurrentRequests: 1 } });
    const ai = new AiService(db, workspace.id, { fetchImpl: fakeGateway(false) as unknown as typeof fetch });
    expect(await ai.call('document.classify', input)).toMatchObject({ ok: false, error: { code: 'BUDGET_EXCEEDED' } });
  });

  it('rejects responses that do not match the operation contract', async () => {
    const { db, workspace } = await openWorkspace();
    const bad = () => json({ ok: true, requestId: crypto.randomUUID(), operation: 'document.classify', output: { kind: 'poem' }, meta: { provider: 'mock', model: 'm', mock: true, promptVersion: 'p', repaired: false, warnings: [], durationMs: 1 } });
    const ai = new AiService(db, workspace.id, { fetchImpl: fakeGateway(true, bad) as unknown as typeof fetch });
    expect(await ai.call('document.classify', input)).toMatchObject({ ok: false, error: { code: 'MALFORMED_OUTPUT' } });
  });
});

describe('RatePacer', () => {
  it('waits for the token window to reset when a request would not fit', () => {
    let now = 0;
    const pacer = new RatePacer(() => now);
    pacer.update('m', { remainingTokens: 1_000, resetTokensMs: 30_000 });
    expect(pacer.waitMs('m', 500, 20)).toBe(0);
    expect(pacer.waitMs('m', 5_000, 20)).toBe(30_000);
    now = 10_000;
    expect(pacer.waitMs('m', 5_000, 20)).toBe(20_000);
  });

  it('enforces the local requests-per-minute limit', () => {
    let now = 0;
    const pacer = new RatePacer(() => now);
    pacer.recordRequest();
    pacer.recordRequest();
    expect(pacer.waitMs('m', 10, 2)).toBe(60_000);
    now = 60_000;
    expect(pacer.waitMs('m', 10, 2)).toBe(0);
  });
});
