import { describe, expect, it } from 'vitest';
import {
  EXAM_OUTLINE_MARKDOWN,
  LECTURE_NOTES_PAGES,
  LECTURE_SLIDES,
  PRACTICE_EXAM_BLOCKS,
  READING_TEXT,
  buildDocx,
  buildPdf,
  buildPptx,
  buildZipBomb,
} from '@study-coach/fixtures';
import { strToU8, zipSync } from 'fflate';
import { chunkDocument } from './chunker';
import { decodeText, detectFormat, sanitizeFileName } from './detect';
import { parseDocumentBytes } from './parse';
import { parseDocx } from './parsers/docx';
import { parseMarkdown } from './parsers/markdown';
import { loadNodePdfjs } from '../test/pdfjs-node';
import { parsePptx } from './parsers/pptx';
import { parseText } from './parsers/text';
import { readZipEntries } from './safe-zip';
import { IngestionError } from './types';
import { scanXml } from './xml';

const loadPdfjs = loadNodePdfjs;
const enc = (s: string) => new TextEncoder().encode(s);

describe('format detection', () => {
  it('accepts supported formats only when content matches the extension', () => {
    expect(detectFormat('notes.pdf', buildPdf([{ lines: ['Hello'] }]))).toMatchObject({ ok: true, format: 'pdf' });
    expect(detectFormat('slides.pptx', buildPptx([{ title: 'x' }]))).toMatchObject({ ok: true, format: 'pptx' });
    expect(detectFormat('notes.md', enc('# Hi'))).toMatchObject({ ok: true, format: 'markdown' });
    expect(detectFormat('fake.pdf', enc('MZ executable'))).toMatchObject({ ok: false });
    expect(detectFormat('fake.docx', enc('not a zip'))).toMatchObject({ ok: false });
    expect(detectFormat('binary.txt', new Uint8Array([0x41, 0x00, 0x42]))).toMatchObject({ ok: false });
  });

  it('explains unsupported legacy formats instead of pretending to process them', () => {
    const result = detectFormat('lecture.ppt', enc('x'));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toMatch(/\.pptx/);
    expect(detectFormat('empty.txt', new Uint8Array())).toMatchObject({ ok: false, reason: 'The file is empty.' });
  });

  it('sanitizes filenames and decodes BOM-marked text', () => {
    expect(sanitizeFileName('../../etc/pass:wd.txt')).toBe('pass_wd.txt');
    expect(sanitizeFileName('..')).toBe('document');
    expect(decodeText(new Uint8Array([0xef, 0xbb, 0xbf, 0x68, 0x69]))).toBe('hi');
    expect(decodeText(new Uint8Array([0xff, 0xfe, 0x68, 0x00, 0x69, 0x00]))).toBe('hi');
  });
});

describe('XML scanner', () => {
  it('decodes entities and rejects DTDs (no XXE or entity expansion)', () => {
    const events = [...scanXml('<a x="1 &amp; 2"><b>&lt;tag&gt; &#65;</b><c/></a>')];
    expect(events).toContainEqual({ type: 'open', name: 'a', attrs: { x: '1 & 2' }, selfClosing: false });
    expect(events).toContainEqual({ type: 'text', text: '<tag> A' });
    expect(() => [...scanXml('<!DOCTYPE x [<!ENTITY a "aaaa">]><x>&a;</x>')]).toThrow(IngestionError);
  });
});

describe('safe ZIP reading', () => {
  it('stops decompression bombs by counting real output bytes', () => {
    const bomb = buildZipBomb('word/document.xml', 4 * 1024 * 1024);
    expect(bomb.byteLength).toBeLessThan(50_000);
    expect(() => readZipEntries(bomb, () => true, { maxEntries: 10, maxEntryBytes: 1024 * 1024, maxTotalBytes: 2 * 1024 * 1024 })).toThrow(/expands to more data/);
  });

  it('rejects archives with too many entries and corrupted archives', () => {
    const many = zipSync(Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`f${i}.xml`, strToU8('x')])));
    expect(() => readZipEntries(many, () => true, { maxEntries: 10, maxEntryBytes: 1e6, maxTotalBytes: 1e6 })).toThrow(/too many/);
    const truncated = buildDocx([{ type: 'paragraph', text: 'hello world '.repeat(200) }]).slice(0, 300);
    expect(() => parseDocx(truncated)).toThrow(IngestionError);
  });
});

describe('parsers', () => {
  it('parses Markdown structure without rendering HTML', () => {
    const parsed = parseMarkdown(enc(`${EXAM_OUTLINE_MARKDOWN}\n<script>alert(1)</script>\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n![AD-AS](x.png)`));
    expect(parsed.units[0]).toMatchObject({ kind: 'heading', level: 1 });
    expect(parsed.units.filter((u) => u.kind === 'list_item').length).toBeGreaterThanOrEqual(6);
    expect(parsed.units.some((u) => u.text === '<script>alert(1)</script>')).toBe(true); // kept as inert text
    expect(parsed.units.some((u) => u.kind === 'table' && u.text.includes('1 | 2'))).toBe(true);
    expect(parsed.units.some((u) => u.text.includes('[image: AD-AS]'))).toBe(true);
    expect(parsed.warnings.join(' ')).toMatch(/Images/);
  });

  it('parses plain text into sections and paragraphs', () => {
    const parsed = parseText(enc(READING_TEXT));
    expect(parsed.units[0]).toMatchObject({ kind: 'heading', text: 'Inflation expectations (synthetic supplementary reading)' });
    expect(parsed.units.filter((u) => u.kind === 'paragraph')).toHaveLength(2);
  });

  it('extracts DOCX headings, paragraphs, tables and equations with warnings', () => {
    const parsed = parseDocx(buildDocx(PRACTICE_EXAM_BLOCKS.map((b) => ({ ...b })) as Parameters<typeof buildDocx>[0]));
    expect(parsed.units[0]).toMatchObject({ kind: 'heading', level: 1, text: 'Practice final exam (synthetic)' });
    expect(parsed.units.some((u) => u.kind === 'table' && u.text.includes('Disinflation | A fall in the rate of inflation'))).toBe(true);
    expect(parsed.units.some((u) => u.text.includes('[equation:'))).toBe(true);
    expect(parsed.warnings.join(' ')).toMatch(/Tables/);
    expect(parsed.warnings.join(' ')).toMatch(/Equations/);
  });

  it('extracts PPTX slides in order with slide numbers, notes and visual-only slides', () => {
    const parsed = parsePptx(buildPptx(LECTURE_SLIDES));
    expect(parsed.slideCount).toBe(LECTURE_SLIDES.length);
    const titles = parsed.units.filter((u) => u.kind === 'heading').map((u) => [u.slide, u.text]);
    expect(titles[1]).toEqual([2, 'What is inflation?']);
    expect(parsed.units.find((u) => u.text.startsWith('Demand-pull inflation occurs'))?.slide).toBe(4);
    expect(parsed.units.some((u) => u.kind === 'speaker_notes' && u.slide === 2)).toBe(true);
    expect(parsed.requiresVisualExtraction).toBe(true);
    expect(parsed.visualRegions).toContainEqual(expect.objectContaining({ slide: 6 }));
    expect(parsed.units.some((u) => u.kind === 'visual_placeholder' && u.slide === 6)).toBe(true);
  });

  it('extracts PDF text with page numbers and flags image-only pages', async () => {
    const parsed = await parseDocumentBytes(buildPdf(LECTURE_NOTES_PAGES), 'pdf', { loadPdfjs });
    expect(parsed.pageCount).toBe(3);
    expect(parsed.units.find((u) => u.kind === 'heading')).toMatchObject({ text: 'Deflation and disinflation (synthetic notes)', page: 1 });
    expect(parsed.units.find((u) => u.text.startsWith('The real interest rate'))?.page).toBe(2);
    expect(parsed.visualRegions).toContainEqual(expect.objectContaining({ page: 3 }));
    expect(parsed.requiresVisualExtraction).toBe(true);
  });

  it('reports corrupted PDFs and image-only PDFs clearly', async () => {
    const broken = enc('%PDF-1.4\nthis is not really a pdf');
    await expect(parseDocumentBytes(broken, 'pdf', { loadPdfjs })).rejects.toMatchObject({ code: 'CORRUPTED' });
    const scanned = await parseDocumentBytes(buildPdf([{ imageOnly: true }]), 'pdf', { loadPdfjs });
    expect(scanned.units).toEqual([expect.objectContaining({ kind: 'visual_placeholder', page: 1 })]);
  });
});

describe('chunking', () => {
  it('produces deterministic, provenance-preserving chunks', () => {
    const parsed = parsePptx(buildPptx(LECTURE_SLIDES));
    const a = chunkDocument(parsed, 'lecture_slides');
    const b = chunkDocument(parsed, 'lecture_slides');
    expect(a).toEqual(b);
    expect(a.every((c) => c.tokenEstimate <= 1_200)).toBe(true);
    const visual = a.find((c) => c.needsVisual);
    expect(visual?.slide).toBe(6);
    expect(a.find((c) => c.text.includes('Demand-pull inflation occurs'))?.slide).toBeLessThanOrEqual(4);
    expect(a.some((c) => c.warnings.some((w) => w.includes('instructions to an AI')))).toBe(true);
  });

  it('respects the maximum size and never splits a short unit', () => {
    const long = parseMarkdown(enc(`# Big\n\n${Array.from({ length: 40 }, (_, i) => `Paragraph ${i} ${'word '.repeat(60)}.`).join('\n\n')}`));
    const chunks = chunkDocument(long, 'lecture_notes', { targetTokens: 300, maxTokens: 400, minSectionTokens: 100 });
    expect(chunks.length).toBeGreaterThan(5);
    expect(chunks.every((c) => c.tokenEstimate <= 400)).toBe(true);
    expect(chunks.every((c) => c.headingPath[0] === 'Big')).toBe(true);
  });

  it('keeps questions with their answers and labels answer-key material', () => {
    const parsed = parseDocx(buildDocx(PRACTICE_EXAM_BLOCKS.map((b) => ({ ...b })) as Parameters<typeof buildDocx>[0]));
    const chunks = chunkDocument(parsed, 'practice_assessment', { targetTokens: 900, maxTokens: 1_200, minSectionTokens: 300 });
    const withAnswer = chunks.find((c) => c.text.includes('Answer: The real interest rate is 4%.'));
    expect(withAnswer?.text).toContain('Question 2');
    expect(withAnswer?.contentKind).toBe('answer_key');
    expect(chunks.find((c) => c.text.includes('Question 3'))?.contentKind).toBe('assessment_question');
  });

  it('marks exam outline chunks as outline material', () => {
    const chunks = chunkDocument(parseMarkdown(enc(EXAM_OUTLINE_MARKDOWN)), 'exam_outline');
    expect(chunks.every((c) => c.contentKind === 'outline')).toBe(true);
  });
});
