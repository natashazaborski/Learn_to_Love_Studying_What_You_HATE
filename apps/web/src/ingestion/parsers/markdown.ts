import { PIPELINE_VERSIONS } from '@study-coach/core';
import { decodeText } from '../detect';
import { IngestionError, type ParsedDocument, type ParsedUnit } from '../types';

/**
 * Deterministic Markdown structure parser. Markdown is never rendered as HTML:
 * raw HTML in the file is kept as literal text, so nothing can execute.
 */
export function parseMarkdown(bytes: Uint8Array): ParsedDocument {
  const text = decodeText(bytes).replace(/\r\n?/g, '\n');
  const units: ParsedUnit[] = [];
  const warnings = new Set<string>();
  const lines = text.split('\n');
  let paragraph: string[] = [];
  let table: string[] = [];
  let inFence = false;
  let fence: string[] = [];

  const flushParagraph = () => {
    const joined = paragraph.join(' ').replace(/\s+/g, ' ').trim();
    if (joined) units.push({ kind: 'paragraph', text: joined });
    paragraph = [];
  };
  const flushTable = () => {
    if (table.length === 0) return;
    const rows = table
      .filter((row) => !/^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(row))
      .map((row) =>
        row
          .trim()
          .replace(/^\||\|$/g, '')
          .split('|')
          .map((cell) => cell.trim())
          .join(' | '),
      );
    units.push({ kind: 'table', text: rows.join('\n') });
    warnings.add('Tables were converted to plain text rows.');
    table = [];
  };

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!;
    if (/^\s*(```|~~~)/.test(line)) {
      if (inFence) {
        if (fence.length) units.push({ kind: 'paragraph', text: fence.join('\n') });
        fence = [];
        inFence = false;
      } else {
        flushParagraph();
        flushTable();
        inFence = true;
      }
      continue;
    }
    if (inFence) {
      fence.push(line);
      continue;
    }
    if (/^\s*\|.*\|\s*$/.test(line)) {
      flushParagraph();
      table.push(line);
      continue;
    }
    flushTable();
    const heading = /^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (heading) {
      flushParagraph();
      units.push({ kind: 'heading', level: heading[1]!.length, text: heading[2]!.trim() });
      continue;
    }
    // Setext headings: "Title" underlined with === or ---.
    const next = lines[index + 1];
    if (line.trim() && paragraph.length === 0 && next !== undefined && /^\s*(=+|-+)\s*$/.test(next) && next.trim().length >= 3) {
      units.push({ kind: 'heading', level: next.trim().startsWith('=') ? 1 : 2, text: line.trim() });
      index += 1;
      continue;
    }
    const item = /^\s*(?:[-*+]|\d+[.)])\s+(.+)$/.exec(line);
    if (item) {
      flushParagraph();
      units.push({ kind: 'list_item', text: item[1]!.trim() });
      continue;
    }
    if (!line.trim()) {
      flushParagraph();
      continue;
    }
    paragraph.push(line.replace(/^\s*>\s?/, ''));
  }
  if (inFence && fence.length) units.push({ kind: 'paragraph', text: fence.join('\n') });
  flushParagraph();
  flushTable();

  for (const unit of units) {
    if (/!\[[^\]]*\]\([^)]*\)/.test(unit.text)) {
      unit.text = unit.text.replace(/!\[([^\]]*)\]\([^)]*\)/g, (_m, alt: string) => `[image: ${alt || 'untitled'}]`);
      warnings.add('Images referenced in the Markdown were not analysed.');
    }
    // Links keep their text; URLs are not followed or loaded.
    unit.text = unit.text.replace(/\[([^\]]+)\]\((?:[^)]*)\)/g, '$1');
  }
  if (units.length === 0) throw new IngestionError('EMPTY', 'This file has no readable text.');
  return {
    format: 'markdown',
    parserVersion: PIPELINE_VERSIONS.parser,
    units,
    warnings: [...warnings],
    visualRegions: [],
    requiresVisualExtraction: false,
  };
}
