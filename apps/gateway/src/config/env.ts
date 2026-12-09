import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parseEnv } from 'node:util';
import { z } from 'zod';
import { PROVIDER_IDS } from '@study-coach/core';

export const DEFAULT_ALLOWED_ORIGINS = [
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:4173',
  'http://127.0.0.1:4173',
];

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
export const isLoopbackHost = (host: string): boolean => LOOPBACK_HOSTS.has(host.toLowerCase());

export interface GatewayConfig {
  provider: (typeof PROVIDER_IDS)[number];
  groq: {
    /** Held only in this process. Never logged, returned or serialized. */
    apiKey: string | null;
    textModel: string;
    fastModel: string;
  };
  host: string;
  port: number;
  requestTimeoutMs: number;
  allowedOrigins: string[];
  rateLimitPerMinute: number;
  maxBodyBytes: number;
  allowNonLoopback: boolean;
  /** Development only: include the model's raw malformed output in error responses. Off by default. */
  debugRawOutput: boolean;
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

const optionalString = z
  .string()
  .optional()
  .transform((value) => (value && value.trim() !== '' ? value.trim() : undefined));

const intFromEnv = (fallback: number, min: number, max: number) =>
  optionalString.pipe(
    z
      .string()
      .regex(/^\d+$/, 'must be a whole number')
      .transform(Number)
      .pipe(z.number().int().min(min).max(max))
      .optional(),
  ).transform((value) => value ?? fallback);

const EnvSchema = z.object({
  AI_PROVIDER: optionalString.pipe(z.enum(PROVIDER_IDS).optional()).transform((v) => v ?? 'mock'),
  GROQ_API_KEY: optionalString,
  GROQ_TEXT_MODEL: optionalString.transform((v) => v ?? 'openai/gpt-oss-120b'),
  GROQ_FAST_MODEL: optionalString.transform((v) => v ?? 'openai/gpt-oss-20b'),
  GATEWAY_HOST: optionalString.transform((v) => v ?? '127.0.0.1'),
  GATEWAY_PORT: intFromEnv(3001, 1, 65_535),
  AI_REQUEST_TIMEOUT_MS: intFromEnv(30_000, 100, 300_000),
  GATEWAY_ALLOWED_ORIGINS: optionalString,
  GATEWAY_RATE_LIMIT_PER_MINUTE: intFromEnv(30, 1, 10_000),
  GATEWAY_MAX_BODY_BYTES: intFromEnv(32_768, 1_024, 1_048_576),
  GATEWAY_ALLOW_NON_LOOPBACK: optionalString.transform((v) => v === 'true'),
  GATEWAY_DEBUG_RAW_OUTPUT: optionalString.transform((v) => v === 'true'),
});

export interface LoadedConfig {
  config: GatewayConfig;
  /** Secret-free descriptions of configuration that blocks the selected provider. */
  issues: string[];
}

/** Parses configuration. Throws ConfigError for invalid values; reports missing credentials as issues. */
export function loadConfig(env: Record<string, string | undefined>): LoadedConfig {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    const fields = parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`);
    throw new ConfigError(`Invalid gateway configuration — ${fields.join('; ')}`);
  }
  const e = parsed.data;

  if (!isLoopbackHost(e.GATEWAY_HOST) && !e.GATEWAY_ALLOW_NON_LOOPBACK) {
    throw new ConfigError(
      `GATEWAY_HOST=${e.GATEWAY_HOST} is not a loopback address. The gateway holds your API key and must not be exposed ` +
        'to the network. Set GATEWAY_ALLOW_NON_LOOPBACK=true only if you have added your own authentication in front of it.',
    );
  }

  const allowedOrigins = e.GATEWAY_ALLOWED_ORIGINS
    ? e.GATEWAY_ALLOWED_ORIGINS.split(',').map((origin) => origin.trim()).filter(Boolean)
    : DEFAULT_ALLOWED_ORIGINS;
  for (const origin of allowedOrigins) {
    if (!/^https?:\/\/[^/\s]+$/.test(origin)) {
      throw new ConfigError(`GATEWAY_ALLOWED_ORIGINS contains an invalid origin: "${origin}"`);
    }
  }

  const issues: string[] = [];
  if (e.AI_PROVIDER === 'groq' && !e.GROQ_API_KEY) {
    issues.push('AI_PROVIDER is "groq" but GROQ_API_KEY is not set in the gateway environment.');
  }

  return {
    config: {
      provider: e.AI_PROVIDER,
      groq: { apiKey: e.GROQ_API_KEY ?? null, textModel: e.GROQ_TEXT_MODEL, fastModel: e.GROQ_FAST_MODEL },
      host: e.GATEWAY_HOST,
      port: e.GATEWAY_PORT,
      requestTimeoutMs: e.AI_REQUEST_TIMEOUT_MS,
      allowedOrigins,
      rateLimitPerMinute: e.GATEWAY_RATE_LIMIT_PER_MINUTE,
      maxBodyBytes: e.GATEWAY_MAX_BODY_BYTES,
      allowNonLoopback: e.GATEWAY_ALLOW_NON_LOOPBACK,
      debugRawOutput: e.GATEWAY_DEBUG_RAW_OUTPUT,
    },
    issues,
  };
}

/** Walks up from `start` to the pnpm workspace root. */
export function findRepoRoot(start: string = process.cwd()): string | null {
  let dir = resolve(start);
  for (;;) {
    if (existsSync(join(dir, 'pnpm-workspace.yaml'))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/**
 * Loads `<repo root>/.env.local` then `<repo root>/.env` into `target`.
 * Variables already present in the real environment always win.
 * Set GATEWAY_ENV_FILE=none to disable file loading (used by e2e tests).
 */
export function loadEnvFiles(target: Record<string, string | undefined> = process.env): string[] {
  if (target.GATEWAY_ENV_FILE === 'none') return [];
  const root = findRepoRoot();
  if (!root) return [];
  const loaded: string[] = [];
  for (const name of ['.env.local', '.env']) {
    const file = join(root, name);
    if (!existsSync(file)) continue;
    const values = parseEnv(readFileSync(file, 'utf8'));
    for (const [key, value] of Object.entries(values)) {
      if (target[key] === undefined && value !== undefined) target[key] = value;
    }
    loaded.push(name);
  }
  return loaded;
}
