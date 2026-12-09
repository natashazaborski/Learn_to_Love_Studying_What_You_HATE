import { z } from 'zod';
import type { AiOperation, ModelMessage, ProviderCapability } from '@study-coach/core';
import { BASE_POLICY, type PromptTemplate } from '@study-coach/prompts';

/**
 * An allowed AI operation. The gateway owns the prompt, model routing, token
 * and context budgets, timeout and output checks; the browser only names the
 * operation and supplies bounded, validated input.
 */
export interface OperationDefinition<TInput, TOutput> {
  operation: AiOperation;
  inputSchema: z.ZodType<TInput>;
  outputSchema: z.ZodType<TOutput>;
  schemaName: string;
  /** `text` = configured strong reasoning model, `fast` = configured lightweight model. */
  modelTier: 'text' | 'fast';
  requiredCapabilities: ProviderCapability[];
  /** Upper bound on the serialized input size (characters). */
  maxInputChars: number;
  maxOutputTokens: number;
  /** Operation timeout; the configured AI_REQUEST_TIMEOUT_MS acts as a ceiling. */
  timeoutMs: number;
  /** One bounded repair attempt is made for malformed structured output. */
  maxRepairAttempts: 0 | 1;
  prompts: PromptTemplate[];
  buildMessages(input: TInput): ModelMessage[];
  /**
   * Semantic checks after schema validation (grounding, key validity). May
   * drop invalid items with warnings, or reject the output entirely.
   */
  refine?(output: TOutput, input: TInput): { output: TOutput; warnings: string[] } | { error: string };
  /** Deterministic synthetic output used by the mock provider. */
  mock(input: TInput): TOutput;
}

export function promptVersionOf(prompts: PromptTemplate[]): string {
  return [BASE_POLICY, ...prompts].map((p) => `${p.id}@${p.version}`).join('+');
}

export function systemMessage(prompts: PromptTemplate[]): ModelMessage {
  return { role: 'system', content: [BASE_POLICY, ...prompts].map((p) => ({ type: 'text' as const, text: p.text })) };
}

export function userMessage(text: string): ModelMessage {
  return { role: 'user', content: [{ type: 'text', text }] };
}

/** JSON Schema for provider-side checking. Zod still validates every result. */
export function toProviderJsonSchema(schema: z.ZodType): Record<string, unknown> {
  const { $schema: _ignored, ...jsonSchema } = z.toJSONSchema(schema, { target: 'draft-7', io: 'output' }) as Record<string, unknown>;
  return jsonSchema;
}

/** Rough token estimate for a request: prompt characters / 4 plus the output budget. */
export function estimateRequestTokens(messages: ModelMessage[], maxOutputTokens: number): number {
  const chars = messages.flatMap((m) => m.content).reduce((sum, part) => sum + (part.type === 'text' ? part.text.length : 0), 0);
  return Math.ceil(chars / 4) + maxOutputTokens;
}
