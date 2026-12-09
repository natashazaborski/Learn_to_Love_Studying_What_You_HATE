import type { z } from 'zod';
import type { AiOperation, MockSimulation, ProviderError, ProviderId, RateLimitSnapshot, TokenUsage } from './index';

/**
 * Provider-agnostic model interface. Adapters (mock, Groq, and later Gemini or
 * a local model) implement this; nothing above the adapter layer knows which
 * company serves a request. Adapters run server-side in the gateway.
 */

export interface ModelCapabilities {
  text: boolean;
  /** Can be asked for JSON output (JSON mode or schema mode). */
  structuredJson: boolean;
  /** Supports provider-side JSON-schema checking. Zod still validates every result. */
  strictJsonSchema: boolean;
  /** Accepts image input. */
  vision: boolean;
}

export type MessagePart =
  | { type: 'text'; text: string }
  /** Reserved for the handwriting phase. Adapters must reject it if the model lacks vision. */
  | { type: 'image'; mimeType: 'image/jpeg' | 'image/png' | 'image/webp'; dataBase64: string };

export interface ModelMessage {
  /** `assistant` is used only for bounded repair requests (the model's previous invalid output). */
  role: 'system' | 'user' | 'assistant';
  content: MessagePart[];
}

export type OutputSpec<T> =
  | { kind: 'text' }
  | {
      kind: 'json';
      /** Short identifier sent to providers that name schemas. */
      schemaName: string;
      /** Runtime validator applied to every result, whatever the provider claims. */
      schema: z.ZodType<T>;
      /** JSON Schema sent to providers that support schema-constrained output. */
      jsonSchema: Record<string, unknown>;
    };

export interface ModelRequest<T> {
  requestId: string;
  operation: AiOperation;
  model: string;
  messages: ModelMessage[];
  output: OutputSpec<T>;
  maxOutputTokens: number;
  temperature?: number;
  /** Aborted on timeout or client cancellation. Adapters must honour it. */
  signal: AbortSignal;
  /**
   * Development and test support, honoured only by the mock provider; the
   * gateway rejects `simulate` while a real provider is active. `output` is the
   * deterministic synthetic output the operation produced for this input.
   */
  mock?: { simulate?: MockSimulation; output?: unknown };
}

interface ResultBase {
  providerId: ProviderId;
  model: string;
  requestId: string;
  usage?: TokenUsage;
  rateLimit?: RateLimitSnapshot;
  warnings: string[];
}

export type ModelResult<T> =
  | (ResultBase & { ok: true; output: T })
  | (ResultBase & {
      ok: false;
      error: ProviderError;
      /**
       * Gateway-internal: the invalid output and a short description of the
       * problem, used for one bounded repair attempt. Never sent to the browser or logged.
       */
      repairable?: { rawOutput: string; issue: string };
    });

export interface ModelProvider {
  readonly id: ProviderId;
  /** Whether this provider has the configuration it needs (never reveals secrets). */
  readonly configured: boolean;
  capabilities(model: string): ModelCapabilities;
  generate<T>(request: ModelRequest<T>): Promise<ModelResult<T>>;
}
