/** Optional live check: how often does the diagnostic need repair or fail? (synthetic content only) */
import { describe, expect, it } from 'vitest';
import { AiResponseSchema } from '@study-coach/core';
import { GroqProvider } from '../../apps/gateway/src/adapters';
import { createApp } from '../../apps/gateway/src/app';
import { loadConfig, loadEnvFiles } from '../../apps/gateway/src/config/env';
import { silentLogger } from '../../apps/gateway/src/middleware/logging';

loadEnvFiles();
const enabled = process.env.ENABLE_LIVE_AI_TESTS === 'true' && Boolean(process.env.GROQ_API_KEY);

describe.skipIf(!enabled)('live diagnostic reliability', () => {
  it('succeeds in at least 9 of 10 attempts, counting a repair as a success', async () => {
    const { config, issues } = loadConfig({ ...process.env, AI_PROVIDER: 'groq', AI_REQUEST_TIMEOUT_MS: '60000', GATEWAY_RATE_LIMIT_PER_MINUTE: '1000' });
    const app = createApp({ config, configIssues: issues, provider: new GroqProvider({ apiKey: config.groq.apiKey, timeoutMs: 60_000 }), logger: silentLogger });
    let ok = 0;
    let repaired = 0;
    const failures: string[] = [];
    for (let i = 0; i < 10; i += 1) {
      const res = await app.request('http://127.0.0.1/api/ai', {
        method: 'POST',
        headers: { 'content-type': 'application/json', host: '127.0.0.1:3001' },
        body: JSON.stringify({ requestId: crypto.randomUUID(), operation: 'diagnostic.ping', schemaVersion: 1, input: { probe: 'connection-test' } }),
      });
      const body = AiResponseSchema.parse(await res.json());
      if (body.ok) {
        ok += 1;
        if (body.meta.repaired) repaired += 1;
      } else failures.push(body.error.code);
      const remaining = body.ok ? body.meta.rateLimit?.remainingTokens : body.meta?.rateLimit?.remainingTokens;
      if (remaining !== undefined && remaining < 4_000) await new Promise((r) => setTimeout(r, 20_000));
    }
    console.log(`diagnostic: ok=${ok}/10 repaired=${repaired} failures=${JSON.stringify(failures)}`);
    expect(ok).toBeGreaterThanOrEqual(9);
  });
});
