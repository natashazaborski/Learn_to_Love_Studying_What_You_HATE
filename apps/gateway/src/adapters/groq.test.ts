import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DiagnosticOutputSchema, type ModelRequest } from '@study-coach/core';
import { SYNTHETIC_TUTOR_TURN } from '@study-coach/fixtures/economics';
import { toProviderJsonSchema } from '../operations';
import { GroqProvider } from './groq';

/**
 * Drives the real Groq SDK against a local fake HTTP server, so error mapping
 * is tested against genuine SDK error classes. No request leaves the machine.
 */
type Handler = (req: IncomingMessage, body: string, res: ServerResponse) => void;

let server: Server;
let baseURL: string;
let handler: Handler;
let received: { headers: IncomingMessage['headers']; body: Record<string, unknown> }[] = [];

const send = (res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) => {
  res.writeHead(status, { 'content-type': 'application/json', ...headers });
  res.end(JSON.stringify(body));
};

const completion = (content: string | null, usage = { prompt_tokens: 120, completion_tokens: 80, total_tokens: 200 }) => ({
  id: 'chatcmpl-test',
  object: 'chat.completion',
  created: 0,
  model: 'openai/gpt-oss-20b',
  choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content } }],
  usage,
});

beforeAll(async () => {
  server = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      received.push({ headers: req.headers, body: body ? JSON.parse(body) : {} });
      handler(req, body, res);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseURL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

beforeEach(() => {
  received = [];
  handler = (_req, _body, res) => send(res, 200, completion(JSON.stringify(SYNTHETIC_TUTOR_TURN)));
});

const SECRET = 'gsk_test_key_never_logged';

function provider(apiKey: string | null = SECRET, timeoutMs = 2_000) {
  return new GroqProvider({ apiKey, timeoutMs, baseURL });
}

function request(overrides: Partial<ModelRequest<unknown>> = {}): ModelRequest<unknown> {
  return {
    requestId: 'req-1',
    operation: 'diagnostic.ping',
    model: 'openai/gpt-oss-20b',
    messages: [
      { role: 'system', content: [{ type: 'text', text: 'system' }] },
      { role: 'user', content: [{ type: 'text', text: 'synthetic' }] },
    ],
    output: {
      kind: 'json',
      schemaName: 'diagnostic_tutor_turn',
      schema: DiagnosticOutputSchema,
      jsonSchema: toProviderJsonSchema(DiagnosticOutputSchema),
    },
    maxOutputTokens: 500,
    signal: AbortSignal.timeout(2_000),
    ...overrides,
  };
}

describe('GroqProvider', () => {
  it('returns validated structured output with usage, using strict JSON schema mode for capable models', async () => {
    const result = await provider().generate(request());
    expect(result).toMatchObject({
      ok: true,
      providerId: 'groq',
      model: 'openai/gpt-oss-20b',
      requestId: 'req-1',
      output: SYNTHETIC_TUTOR_TURN,
      usage: { promptTokens: 120, completionTokens: 80, totalTokens: 200 },
    });
    const sent = received[0]!;
    expect(sent.headers.authorization).toBe(`Bearer ${SECRET}`);
    expect(sent.body).toMatchObject({
      model: 'openai/gpt-oss-20b',
      max_completion_tokens: 500,
      response_format: { type: 'json_schema', json_schema: { name: 'diagnostic_tutor_turn', strict: true } },
    });
  });

  it('falls back to plain JSON mode for unknown models', async () => {
    await provider().generate(request({ model: 'someone/new-model' }));
    expect(received[0]!.body.response_format).toEqual({ type: 'json_object' });
    expect(received[0]!.body).not.toHaveProperty('reasoning_effort');
  });

  it('reports a missing key as PROVIDER_NOT_CONFIGURED without any network call', async () => {
    const unconfigured = provider(null);
    expect(unconfigured.configured).toBe(false);
    expect(await unconfigured.generate(request())).toMatchObject({ ok: false, error: { code: 'PROVIDER_NOT_CONFIGURED' } });
    expect(received).toHaveLength(0);
  });

  it('rejects vision input for text-only models with a typed error and no network call', async () => {
    const result = await provider().generate(
      request({ messages: [{ role: 'user', content: [{ type: 'image', mimeType: 'image/png', dataBase64: 'AAAA' }] }] }),
    );
    expect(result).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED_CAPABILITY', capability: 'vision' } });
    expect(received).toHaveLength(0);
  });

  it('normalizes 429 responses into RATE_LIMITED with retry timing, without SDK retries', async () => {
    handler = (_req, _body, res) => send(res, 429, { error: { message: 'Rate limit reached', type: 'tokens' } }, { 'retry-after': '7' });
    const result = await provider().generate(request());
    expect(result).toMatchObject({ ok: false, error: { code: 'RATE_LIMITED', retryAfterMs: 7_000, retryable: true } });
    expect(received).toHaveLength(1);
  });

  it.each([
    [401, { error: { message: 'Invalid API Key' } }, 'PROVIDER_AUTH_FAILED'],
    [404, { error: { message: 'model not found' } }, 'PROVIDER_ERROR'],
    [400, { error: { message: 'Failed to generate JSON', code: 'json_validate_failed' } }, 'MALFORMED_OUTPUT'],
    [400, { error: { message: 'bad request' } }, 'PROVIDER_ERROR'],
    [503, { error: { message: 'over capacity' } }, 'PROVIDER_UNAVAILABLE'],
  ])('maps HTTP %i to %s', async (status, body, code) => {
    handler = (_req, _body, res) => send(res, status, body);
    const result = await provider().generate(request());
    expect(result).toMatchObject({ ok: false, error: { code } });
  });

  it('never forwards raw provider messages or the key in errors', async () => {
    handler = (_req, _body, res) => send(res, 401, { error: { message: `Invalid API Key ${SECRET}` } });
    const result = await provider().generate(request());
    expect(JSON.stringify(result)).not.toContain(SECRET);
  });

  it('flags malformed and schema-violating model output', async () => {
    handler = (_req, _body, res) => send(res, 200, completion('Sure! Here is your JSON: {'));
    expect(await provider().generate(request())).toMatchObject({ ok: false, error: { code: 'MALFORMED_OUTPUT' } });

    handler = (_req, _body, res) => send(res, 200, completion(JSON.stringify({ isSyntheticContent: true })));
    expect(await provider().generate(request())).toMatchObject({ ok: false, error: { code: 'MALFORMED_OUTPUT' } });

    handler = (_req, _body, res) => send(res, 200, completion(null));
    expect(await provider().generate(request())).toMatchObject({ ok: false, error: { code: 'MALFORMED_OUTPUT' } });
  });

  it('times out a hung provider through the abort signal', async () => {
    handler = () => {
      /* never respond */
    };
    const result = await provider().generate(request({ signal: AbortSignal.timeout(100) }));
    expect(result).toMatchObject({ ok: false, error: { code: 'TIMEOUT' } });
  });

  it('reports client cancellation as CANCELLED', async () => {
    handler = () => {
      /* never respond */
    };
    const controller = new AbortController();
    const pending = provider().generate(request({ signal: controller.signal }));
    setTimeout(() => controller.abort(), 50);
    expect(await pending).toMatchObject({ ok: false, error: { code: 'CANCELLED' } });
  });

  it('reports an unreachable provider as PROVIDER_UNAVAILABLE', async () => {
    const offline = new GroqProvider({ apiKey: SECRET, timeoutMs: 1_000, baseURL: 'http://127.0.0.1:9' });
    expect(await offline.generate(request())).toMatchObject({ ok: false, error: { code: 'PROVIDER_UNAVAILABLE' } });
  });
});
