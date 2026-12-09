import { describe, expect, it } from 'vitest';
import { type ModelProvider } from '@study-coach/core';
import { createApp } from './app';
import { loadConfig } from './config/env';
import { PROFILE_NORMALIZE } from '@study-coach/prompts';

/**
 * Local only: a stub provider that always returns an invalid profile object,
 * so no network call is made. Checks that the debug output appears only when
 * the flag is on, and that validation still rejects the output either way.
 */
const BAD_OUTPUT = '{"summary":"x","uncertainties":[{"text":"not a string"}]}';

function stub(): ModelProvider {
  return {
    id: 'mock',
    configured: true,
    capabilities: () => ({ text: true, structuredJson: true, strictJsonSchema: true, vision: false }),
    generate: async (request) => ({
      ok: false,
      error: { code: 'MALFORMED_OUTPUT', message: 'The AI output did not match the expected format.', retryable: true },
      repairable: { rawOutput: BAD_OUTPUT, issue: "'/uncertainties/0' does not validate: expected string" },
      providerId: 'mock',
      model: request.model,
      requestId: request.requestId,
      warnings: [],
    }),
  };
}

const body = {
  requestId: '7f1c2a6e-1111-4000-8000-0000000000aa',
  operation: 'profile.normalize',
  schemaVersion: 1,
  input: { source: 'imported_markdown', markdown: '# Interests\n- AI' },
};

async function post(debugRawOutput: boolean) {
  const { config, issues } = loadConfig({ GATEWAY_RATE_LIMIT_PER_MINUTE: '1000', ...(debugRawOutput ? { GATEWAY_DEBUG_RAW_OUTPUT: 'true' } : {}) });
  const app = createApp({ config, configIssues: issues, provider: stub(), logger: () => {} });
  const res = await app.request('http://127.0.0.1:3001/api/ai', {
    method: 'POST',
    headers: { 'content-type': 'application/json', host: '127.0.0.1:3001', origin: 'http://127.0.0.1:5173' },
    body: JSON.stringify(body),
  });
  return { status: res.status, json: (await res.json()) as Record<string, unknown> };
}

describe('debug raw output', () => {
  it('is off by default: malformed output is rejected and not shown', async () => {
    const { status, json } = await post(false);
    expect(status).toBe(502);
    expect(json.ok).toBe(false);
    expect(json).not.toHaveProperty('debug');
    expect(JSON.stringify(json)).not.toContain('not a string');
  });

  it('when enabled, returns the raw output for display, but still rejects it', async () => {
    const { status, json } = await post(true);
    expect(status).toBe(502);
    expect(json.ok).toBe(false);
    expect(json.error).toMatchObject({ code: 'MALFORMED_OUTPUT' });
    expect(json.debug).toEqual({ rawOutput: BAD_OUTPUT, issue: "'/uncertainties/0' does not validate: expected string" });
  });

  it('the profile prompt now states the required shape for uncertainties', () => {
    expect(PROFILE_NORMALIZE.version).toBe('1.1.0');
    expect(PROFILE_NORMALIZE.text).toContain('"uncertainties" is an array of plain strings');
  });
});
