import { describe, expect, it } from 'vitest';
import { ConfigError, DEFAULT_ALLOWED_ORIGINS, loadConfig } from './env';

describe('gateway configuration', () => {
  it('defaults to mock mode on loopback with no credentials required', () => {
    const { config, issues } = loadConfig({});
    expect(config).toMatchObject({
      provider: 'mock',
      host: '127.0.0.1',
      port: 3001,
      requestTimeoutMs: 30_000,
      allowedOrigins: DEFAULT_ALLOWED_ORIGINS,
      groq: { apiKey: null, textModel: 'openai/gpt-oss-120b', fastModel: 'openai/gpt-oss-20b' },
    });
    expect(issues).toEqual([]);
  });

  it('reports a missing Groq key as a configuration issue instead of falling back to mock', () => {
    const { config, issues } = loadConfig({ AI_PROVIDER: 'groq', GROQ_API_KEY: '' });
    expect(config.provider).toBe('groq');
    expect(issues).toEqual(['AI_PROVIDER is "groq" but GROQ_API_KEY is not set in the gateway environment.']);
  });

  it('accepts configurable model identifiers', () => {
    const { config } = loadConfig({ AI_PROVIDER: 'groq', GROQ_API_KEY: 'k', GROQ_TEXT_MODEL: 'vendor/model-a', GROQ_FAST_MODEL: 'vendor/model-b' });
    expect(config.groq).toMatchObject({ textModel: 'vendor/model-a', fastModel: 'vendor/model-b' });
  });

  it('fails fast on invalid values', () => {
    expect(() => loadConfig({ AI_PROVIDER: 'openai' })).toThrow(ConfigError);
    expect(() => loadConfig({ GATEWAY_PORT: 'eighty' })).toThrow(ConfigError);
    expect(() => loadConfig({ AI_REQUEST_TIMEOUT_MS: '5' })).toThrow(ConfigError);
    expect(() => loadConfig({ GATEWAY_ALLOWED_ORIGINS: 'http://ok:1,not a url' })).toThrow(ConfigError);
  });

  it('refuses to bind to a non-loopback address unless explicitly allowed', () => {
    expect(() => loadConfig({ GATEWAY_HOST: '0.0.0.0' })).toThrow(/not a loopback address/);
    expect(loadConfig({ GATEWAY_HOST: '0.0.0.0', GATEWAY_ALLOW_NON_LOOPBACK: 'true' }).config.host).toBe('0.0.0.0');
  });

  it('never includes the API key in error messages', () => {
    try {
      loadConfig({ GROQ_API_KEY: 'gsk_canary_secret', AI_PROVIDER: 'nope' });
    } catch (error) {
      expect(String(error)).not.toContain('gsk_canary_secret');
    }
  });
});
