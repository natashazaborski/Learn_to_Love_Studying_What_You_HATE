import { ASSESSMENT_DOCUMENT_KINDS, estimateTokens, looksLikePromptInjection, type DocumentKind } from '@study-coach/core';
import type { ParsedDocument, ParsedUnit } from './types';

export interface ChunkingOptions {
  /** Preferred chunk size. */
  targetTokens: number;
  /** Hard ceiling; a chunk is closed before exceeding it. */
  maxTokens: number;
  /** A new section starts a new chunk only once the current chunk has at least this many tokens. */
  minSectionTokens: number;
}

export const DEFAULT_CHUNKING: ChunkingOptions = { targetTokens: 900, maxTokens: 1_200, minSectionTokens: 300 };

export type ChunkContentKind = 'content' | 'outline' | 'assessment_question' | 'answer_key' | 'speaker_notes';

export interface DraftChunk {
  ordinal: number;
  text: string;
  headingPath: string[];
  heading?: string;
  page?: number;
  pageEnd?: number;
  slide?: number;
  slideEnd?: number;
  startOffset: number;
  endOffset: number;
  tokenEstimate: number;
  contentKind: ChunkContentKind;
  /** Visual-only placeholder chunks are kept for the coverage audit but not sent to the model. */
  needsVisual: boolean;
  warnings: string[];
  /** Offsets in `text` where a new page or slide begins. */
  marks: Array<{ offset: number; page?: number; slide?: number }>;
}

const QUESTION = /^(?:question|q)\s*\d+\b|^\(?\d{1,3}[.)]\s+\S.*\?\s*$/i;
const ANSWER = /^(?:answer|solution|ans|model answer|marking)\b/i;

function renderUnit(unit: ParsedUnit): string {
  switch (unit.kind) {
    case 'list_item':
      return `- ${unit.text}`;
    case 'speaker_notes':
      return `Speaker notes: ${unit.text}`;
    default:
      return unit.text;
  }
}

function splitLong(text: string, maxTokens: number): string[] {
  const sentences = text.split(/(?<=[.!?])\s+/);
  const pieces: string[] = [];
  let current = '';
  for (const sentence of sentences) {
    if (current && estimateTokens(`${current} ${sentence}`) > maxTokens) {
      pieces.push(current);
      current = '';
    }
    if (estimateTokens(sentence) > maxTokens) {
      // A single enormous "sentence" (e.g. a table dump): split by characters.
      const size = maxTokens * 4;
      for (let i = 0; i < sentence.length; i += size) pieces.push(sentence.slice(i, i + size));
      continue;
    }
    current = current ? `${current} ${sentence}` : sentence;
  }
  if (current) pieces.push(current);
  return pieces;
}

/**
 * Deterministic, structure-aware chunking (Phase 02 §10). Chunks follow
 * headings, slides, paragraphs and question/answer groups; a unit is never
 * split unless it alone exceeds the maximum. Small sections are merged so
 * chunks approach the target size. The same input always yields the same chunks.
 *
 * Overlap: instead of duplicating text between chunks, each chunk carries its
 * heading path, which gives the model the surrounding context.
 */
export function chunkDocument(parsed: ParsedDocument, kind: DocumentKind, options: ChunkingOptions = DEFAULT_CHUNKING): DraftChunk[] {
  const isAssessment = (ASSESSMENT_DOCUMENT_KINDS as readonly string[]).includes(kind);
  const chunks: DraftChunk[] = [];
  const headingStack: Array<{ level: number; text: string }> = [];
  let offset = 0;

  let current: { units: Array<{ unit: ParsedUnit; text: string; start: number; end: number }>; headingPath: string[]; hasQuestion: boolean; hasAnswer: boolean } | null = null;
  const tokensOf = () => (current ? estimateTokens(current.units.map((u) => u.text).join('\n')) : 0);

  const emit = (units: Array<{ unit: ParsedUnit; text: string; start: number; end: number }>, headingPath: string[], flags: { question: boolean; answer: boolean; visual: boolean }, extraWarnings: string[] = []) => {
    const text = units.map((u) => u.text).join('\n').trim();
    if (!text) return;
    const pages = units.map((u) => u.unit.page).filter((p): p is number => p !== undefined);
    const slides = units.map((u) => u.unit.slide).filter((s): s is number => s !== undefined);
    const allNotes = units.every((u) => u.unit.kind === 'speaker_notes' || u.unit.kind === 'heading');
    const contentKind: ChunkContentKind =
      kind === 'exam_outline'
        ? 'outline'
        : kind === 'answer_key' || kind === 'marking_rubric'
          ? 'answer_key'
          : isAssessment && flags.answer
            ? 'answer_key'
            : isAssessment && flags.question
              ? 'assessment_question'
              : allNotes && units.some((u) => u.unit.kind === 'speaker_notes')
                ? 'speaker_notes'
                : 'content';
    const warnings = [...extraWarnings];
    const marks: DraftChunk['marks'] = [];
    let cursor = 0;
    let last: string | null = null;
    for (const u of units) {
      const key = `${u.unit.page ?? ''}|${u.unit.slide ?? ''}`;
      if (key !== last && (u.unit.page !== undefined || u.unit.slide !== undefined)) {
        marks.push({ offset: cursor, ...(u.unit.page !== undefined ? { page: u.unit.page } : {}), ...(u.unit.slide !== undefined ? { slide: u.unit.slide } : {}) });
        last = key;
      }
      cursor += u.text.length + 1;
    }
    if (looksLikePromptInjection(text)) warnings.push('Contains text that looks like instructions to an AI. It is treated only as course text.');
    if (units.some((u) => u.unit.kind === 'table')) warnings.push('Contains a table converted to plain text.');
    if (/\[equation:/.test(text)) warnings.push('Contains an equation extracted as plain text.');
    chunks.push({
      ordinal: chunks.length,
      text,
      headingPath,
      ...(headingPath.length ? { heading: headingPath[headingPath.length - 1]! } : {}),
      ...(pages.length ? { page: Math.min(...pages), pageEnd: Math.max(...pages) } : {}),
      ...(slides.length ? { slide: Math.min(...slides), slideEnd: Math.max(...slides) } : {}),
      startOffset: units[0]!.start,
      endOffset: units[units.length - 1]!.end,
      tokenEstimate: estimateTokens(text),
      contentKind,
      needsVisual: flags.visual,
      warnings,
      marks,
    });
  };

  const flush = () => {
    if (current && current.units.length > 0) {
      emit(current.units, current.headingPath, { question: current.hasQuestion, answer: current.hasAnswer, visual: false });
    }
    current = null;
  };

  for (const unit of parsed.units) {
    const text = renderUnit(unit);
    const start = offset;
    const end = offset + text.length;
    offset = end + 1;
    const entry = { unit, text, start, end };

    if (unit.kind === 'visual_placeholder') {
      flush();
      emit([entry], headingStack.map((h) => h.text), { question: false, answer: false, visual: true });
      continue;
    }

    if (unit.kind === 'heading') {
      const level = unit.level ?? 1;
      while (headingStack.length > 0 && headingStack[headingStack.length - 1]!.level >= level) headingStack.pop();
      headingStack.push({ level, text: unit.text });
      if (level <= 2 && current && tokensOf() >= options.minSectionTokens) flush();
    }

    const isQuestion = isAssessment && QUESTION.test(unit.text);
    const isAnswer = ANSWER.test(unit.text);
    // Each question starts a new group; its answer stays with it.
    if (isQuestion && current?.hasQuestion) flush();

    const unitTokens = estimateTokens(text);
    if (unitTokens > options.maxTokens) {
      flush();
      const path = headingStack.map((h) => h.text);
      const pieces = splitLong(text, options.targetTokens);
      pieces.forEach((piece, i) => {
        const pieceStart = start + text.indexOf(piece.slice(0, 20));
        emit([{ unit, text: piece, start: Math.max(start, pieceStart), end: Math.min(end, Math.max(start, pieceStart) + piece.length) }], path, { question: isQuestion, answer: isAnswer, visual: false }, [
          `Long passage split into ${pieces.length} parts (part ${i + 1}).`,
        ]);
      });
      continue;
    }

    if (current && tokensOf() + unitTokens > options.maxTokens) flush();
    current ??= { units: [], headingPath: headingStack.map((h) => h.text), hasQuestion: false, hasAnswer: false };
    current.units.push(entry);
    current.hasQuestion ||= isQuestion;
    current.hasAnswer ||= isAnswer;
  }
  flush();
  return chunks;
}
