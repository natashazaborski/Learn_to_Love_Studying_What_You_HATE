/**
 * OPTIONAL live smoke test against Groq. Excluded from `pnpm test` and CI.
 *
 *   ENABLE_LIVE_AI_TESTS=true GROQ_API_KEY=... pnpm test:live
 *
 * Sends only synthetic diagnostic content and consumes a small amount of quota.
 */
import { describe, expect, it } from 'vitest';
import { AiResponseSchema } from '@study-coach/core';
import { GroqProvider } from '../../apps/gateway/src/adapters';
import { createApp } from '../../apps/gateway/src/app';
import { loadConfig, loadEnvFiles } from '../../apps/gateway/src/config/env';
import { silentLogger } from '../../apps/gateway/src/middleware/logging';

loadEnvFiles();
const enabled = process.env.ENABLE_LIVE_AI_TESTS === 'true' && Boolean(process.env.GROQ_API_KEY);

describe.skipIf(!enabled)('live Groq diagnostic', () => {
  it('returns a schema-valid, source-grounded diagnostic response', async () => {
    const { config, issues } = loadConfig({ ...process.env, AI_PROVIDER: 'groq', AI_REQUEST_TIMEOUT_MS: '45000' });
    const provider = new GroqProvider({ apiKey: config.groq.apiKey, timeoutMs: config.requestTimeoutMs });
    const app = createApp({ config, configIssues: issues, provider, logger: silentLogger });
    const res = await app.request('http://127.0.0.1/api/ai', {
      method: 'POST',
      headers: { 'content-type': 'application/json', host: '127.0.0.1:3001' },
      body: JSON.stringify({
        requestId: crypto.randomUUID(),
        operation: 'diagnostic.ping',
        schemaVersion: 1,
        input: { probe: 'connection-test' },
      }),
    });
    const body = AiResponseSchema.parse(await res.json());
    if (!body.ok) throw new Error(`Live diagnostic failed: ${body.error.code} — ${body.error.message}`);
    expect(body.meta.provider).toBe('groq');
    expect(body.meta.model).toBe(config.groq.fastModel);
  });
});
