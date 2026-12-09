import { z } from 'zod';
import {
  DiagnosticOutputSchema,
  DiagnosticPingRequestSchema,
  type AiOperation,
  type ModelMessage,
} from '@study-coach/core';
import { SYNTHETIC_DIAGNOSTIC_CONTEXT } from '@study-coach/fixtures';
import { BASE_POLICY, DIAGNOSTIC_PING, dataBlock } from '@study-coach/prompts';

/**
 * An allowed AI operation. The gateway owns the prompt, model tier, token
 * budget and output schema; the browser only names the operation and supplies
 * bounded, validated input.
 */
export interface OperationDefinition<TRequest, TOutput> {
  operation: AiOperation;
  requestSchema: z.ZodType<TRequest>;
  outputSchema: z.ZodType<TOutput>;
  schemaName: string;
  modelTier: 'text' | 'fast';
  maxOutputTokens: number;
  promptVersion: string;
  buildMessages(request: TRequest): ModelMessage[];
  /** Extra semantic checks after schema validation. Returns a failure description or null. */
  verifyOutput?(output: TOutput, request: TRequest): string | null;
}

/** JSON Schema for provider-side constraint. Zod still validates every result. */
export function toProviderJsonSchema(schema: z.ZodType): Record<string, unknown> {
  const { $schema: _ignored, ...jsonSchema } = z.toJSONSchema(schema, { target: 'draft-7' }) as Record<string, unknown>;
  return jsonSchema;
}

type DiagnosticRequest = z.infer<typeof DiagnosticPingRequestSchema>;
type DiagnosticOutput = z.infer<typeof DiagnosticOutputSchema>;

export const diagnosticPing: OperationDefinition<DiagnosticRequest, DiagnosticOutput> = {
  operation: 'diagnostic.ping',
  requestSchema: DiagnosticPingRequestSchema,
  outputSchema: DiagnosticOutputSchema,
  schemaName: 'diagnostic_tutor_turn',
  modelTier: 'fast',
  maxOutputTokens: 1_500,
  promptVersion: `${BASE_POLICY.id}@${BASE_POLICY.version}+${DIAGNOSTIC_PING.id}@${DIAGNOSTIC_PING.version}`,
  buildMessages() {
    // The browser's input is a fixed probe. Only synthetic context is ever sent to the provider.
    const ctx = SYNTHETIC_DIAGNOSTIC_CONTEXT;
    return [
      { role: 'system', content: [{ type: 'text', text: BASE_POLICY.text }, { type: 'text', text: DIAGNOSTIC_PING.text }] },
      {
        role: 'user',
        content: [
          {
            type: 'text',
            text: [
              dataBlock('SOURCE', `chunk id: ${ctx.chunkId}\nheading: ${ctx.heading}\n\n${ctx.text}`),
              dataBlock('INTEREST', ctx.interest),
            ].join('\n\n'),
          },
        ],
      },
    ];
  },
  verifyOutput(output) {
    if (output.tutorTurn.sourceChunkId !== SYNTHETIC_DIAGNOSTIC_CONTEXT.chunkId) {
      return 'The response cited a source that was not provided.';
    }
    if (!output.isSyntheticContent) return 'The response did not mark itself as synthetic content.';
    return null;
  },
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- heterogenous registry; each entry is fully typed above.
export const OPERATIONS: Record<AiOperation, OperationDefinition<any, any>> = {
  'diagnostic.ping': diagnosticPing,
};

export function isAllowedOperation(operation: string): operation is AiOperation {
  return Object.hasOwn(OPERATIONS, operation);
}
