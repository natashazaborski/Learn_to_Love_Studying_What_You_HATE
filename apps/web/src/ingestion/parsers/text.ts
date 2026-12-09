import { PIPELINE_VERSIONS } from '@study-coach/core';
import { decodeText } from '../detect';
import { IngestionError, type ParsedDocument, type ParsedUnit } from '../types';

/**
 * Plain text: paragraphs separated by blank lines. A short line on its own
 * with no closing punctuation, followed by more text, is treated as a section
 * heading so logical sections are preserved.
 */
export function parseText(bytes: Uint8Array): ParsedDocument {
  const text = decodeText(bytes).replace(/\r\n?/g, '\n');
  const blocks = text
    .split(/\n\s*\n/)
    .map((b) => b.trim())
    .filter(Boolean);
  if (blocks.length === 0) throw new IngestionError('EMPTY', 'This file has no readable text.');
  const units: ParsedUnit[] = blocks.map((block, index) => {
    const singleLine = !block.includes('\n');
    const looksLikeHeading =
      singleLine &&
      block.length <= 90 &&
      !/[.!?:;,]$/.test(block) &&
      index < blocks.length - 1 &&
      (/^(\d+(\.\d+)*[.)]?\s+)?[A-Z]/.test(block) || block === block.toUpperCase());
    if (looksLikeHeading) return { kind: 'heading', level: index === 0 ? 1 : 2, text: block };
    return { kind: 'paragraph', text: block.replace(/\s*\n\s*/g, ' ') };
  });
  return { format: 'text', parserVersion: PIPELINE_VERSIONS.parser, units, warnings: [], visualRegions: [], requiresVisualExtraction: false };
}
