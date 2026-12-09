import { z } from 'zod';
import {
  AI_OPERATIONS,
  PROVIDER_ERROR_CODES,
  PROVIDER_IDS,
} from '../constants';
import { UuidSchema } from './common';

export const ProviderIdSchema = z.enum(PROVIDER_IDS);
export const AiOperationSchema = z.enum(AI_OPERATIONS);
export const ProviderErrorCodeSchema = z.enum(PROVIDER_ERROR_CODES);

export const TokenUsageSchema = z.object({
  promptTokens: z.number().int().min(0),
  completionTokens: z.number().int().min(0),
  totalTokens: z.number().int().min(0),
});

export const ProviderCapabilitySchema = z.enum(['text', 'structuredJson', 'vision']);

const errorBase = {
  /** Safe, user-presentable message. Never contains credentials or student content. */
  message: z.string().min(1).max(500),
  retryable: z.boolean(),
};

const OTHER_ERROR_CODES = PROVIDER_ERROR_CODES.filter(
  (code): code is Exclude<(typeof PROVIDER_ERROR_CODES)[number], 'RATE_LIMITED' | 'UNSUPPORTED_CAPABILITY'> =>
    code !== 'RATE_LIMITED' && code !== 'UNSUPPORTED_CAPABILITY',
);

/** Normalized error shape for every provider and gateway failure. */
export const ProviderErrorSchema = z.discriminatedUnion('code', [
  z.object({
    code: z.literal('RATE_LIMITED'),
    ...errorBase,
    /** Milliseconds until a retry is likely to succeed, when the provider tells us. */
    retryAfterMs: z.number().int().min(0).optional(),
  }),
  z.object({
    code: z.literal('UNSUPPORTED_CAPABILITY'),
    ...errorBase,
    capability: ProviderCapabilitySchema,
  }),
  z.object({
    code: z.enum(OTHER_ERROR_CODES),
    ...errorBase,
  }),
]);

// ---------------------------------------------------------------------------
// Operation: diagnostic.ping
// A restricted connection test. It never carries student content: the only
// accepted input is a fixed probe, and the gateway supplies synthetic context.
// ---------------------------------------------------------------------------

export const MOCK_SIMULATIONS = [
  'success',
  'malformed_output',
  /** Malformed on the first attempt, valid after the bounded repair request. */
  'malformed_once',
  'rate_limited',
  'timeout',
  'provider_error',
] as const;
export const MockSimulationSchema = z.enum(MOCK_SIMULATIONS);

export const DiagnosticPingInputSchema = z.strictObject({
  probe: z.literal('connection-test'),
});

export const DiagnosticPingParamsSchema = z.strictObject({
  /** Honoured only when the gateway runs the mock provider; rejected otherwise. */
  simulate: MockSimulationSchema.optional(),
});

/**
 * Structured output the model must return for diagnostic.ping. Deliberately
 * flat and string-typed so it maps onto strict JSON-schema modes.
 */
export const DiagnosticOutputSchema = z.strictObject({
  isSyntheticContent: z.boolean(),
  message: z.string().min(1).max(500),
  tutorTurn: z.strictObject({
    action: z.enum(['TEACH_CONCEPT', 'ASK_PERSONALIZED_QUESTION']),
    conceptTitle: z.string().min(1).max(120),
    explanation: z.string().min(1).max(1500),
    analogyMapping: z
      .array(z.strictObject({ familiar: z.string().min(1).max(300), academic: z.string().min(1).max(300) }))
      .min(1)
      .max(6),
    limitation: z.string().min(1).max(500),
    question: z.string().min(1).max(500),
    /** Must equal a chunk id supplied in the request context. Checked by the gateway. */
    sourceChunkId: z.string().min(1).max(100),
  }),
});

/** Minimal envelope parsed first, so unknown operations get a precise error code. */
export const AiRequestEnvelopeSchema = z.object({
  requestId: UuidSchema,
  operation: z.string().min(1).max(100),
});

/** Provider rate-limit state reported with a response, parsed from x-ratelimit-* headers. */
export const RateLimitSnapshotSchema = z.object({
  limitRequests: z.number().int().min(0).optional(),
  remainingRequests: z.number().int().min(0).optional(),
  resetRequestsMs: z.number().min(0).optional(),
  limitTokens: z.number().int().min(0).optional(),
  remainingTokens: z.number().int().min(0).optional(),
  resetTokensMs: z.number().min(0).optional(),
});

export const AiResponseMetaSchema = z.object({
  provider: ProviderIdSchema,
  model: z.string().min(1).max(200),
  mock: z.boolean(),
  /** Version of the gateway prompt used; part of client cache keys. */
  promptVersion: z.string().min(1).max(100),
  usage: TokenUsageSchema.optional(),
  /** True when a bounded repair request was needed to obtain valid output. */
  repaired: z.boolean(),
  rateLimit: RateLimitSnapshotSchema.optional(),
  warnings: z.array(z.string().max(500)).max(100),
  durationMs: z.number().min(0),
});

export const AiSuccessResponseSchema = z.object({
  ok: z.literal(true),
  requestId: UuidSchema,
  operation: AiOperationSchema,
  /** Validated by the gateway; the client validates it again against the operation contract. */
  output: z.unknown(),
  meta: AiResponseMetaSchema,
});

export const AiErrorResponseSchema = z.object({
  ok: z.literal(false),
  requestId: UuidSchema.nullable(),
  error: ProviderErrorSchema,
  /**
   * Present only when the gateway runs with GATEWAY_DEBUG_RAW_OUTPUT=true, for
   * malformed output. It is shown on the student's own screen, labelled as
   * unvalidated, and is never saved as data.
   */
  debug: z.object({ rawOutput: z.string().max(12_000), issue: z.string().max(500) }).optional(),
  meta: z
    .object({
      provider: ProviderIdSchema.optional(),
      model: z.string().optional(),
      mock: z.boolean().optional(),
      usage: TokenUsageSchema.optional(),
      rateLimit: RateLimitSnapshotSchema.optional(),
    })
    .optional(),
});

export const AiResponseSchema = z.discriminatedUnion('ok', [AiSuccessResponseSchema, AiErrorResponseSchema]);

export const GatewayHealthSchema = z.object({
  status: z.literal('ok'),
  version: z.string(),
  contractVersion: z.number().int(),
  provider: ProviderIdSchema,
  mockMode: z.boolean(),
  /** True when the selected provider has everything it needs to run. */
  configured: z.boolean(),
  /** Human-readable, secret-free descriptions of missing configuration. */
  configurationIssues: z.array(z.string()),
  models: z.object({ text: z.string(), fast: z.string() }),
  operations: z.array(AiOperationSchema),
  /** Per-operation routing so clients can build cache keys and show which model is used. */
  routing: z.record(z.string(), z.object({ model: z.string(), promptVersion: z.string(), tier: z.enum(['text', 'fast']) })),
});
