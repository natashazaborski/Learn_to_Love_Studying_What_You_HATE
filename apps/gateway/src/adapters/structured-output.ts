import type { z } from 'zod';
import type { ProviderError } from '@study-coach/core';
import { providerErrors } from './errors';

export type ParseResult<T> = { ok: true; value: T } | { ok: false; error: ProviderError };

/**
 * Parses and validates raw model text against a Zod schema. Every provider,
 * including the mock, goes through this path: provider-side "strict" modes are
 * never trusted on their own.
 */
export function parseStructuredOutput<T>(raw: string | null | undefined, schema: z.ZodType<T>): ParseResult<T> {
  if (raw === null || raw === undefined || raw.trim() === '') {
    return { ok: false, error: providerErrors.malformed('The AI provider returned an empty response.') };
  }
  let json: unknown;
  try {
    json = JSON.parse(stripCodeFence(raw));
  } catch {
    return { ok: false, error: providerErrors.malformed('The AI provider returned text that is not valid JSON.') };
  }
  const result = schema.safeParse(json);
  if (!result.success) {
    // Report paths only. Values could echo content and are never included.
    const paths = result.error.issues
      .slice(0, 5)
      .map((issue) => issue.path.join('.') || '(root)')
      .join(', ');
    return {
      ok: false,
      error: providerErrors.malformed(`The AI provider's output failed validation at: ${paths}.`),
    };
  }
  return { ok: true, value: result.data };
}

/** Some models wrap JSON in a Markdown fence despite instructions. */
function stripCodeFence(raw: string): string {
  const trimmed = raw.trim();
  const match = /^```(?:json)?\s*\n([\s\S]*?)\n```$/.exec(trimmed);
  return match?.[1] ?? trimmed;
}
