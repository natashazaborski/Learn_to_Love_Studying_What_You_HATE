import { PIPELINE_VERSIONS } from '@study-coach/core';
import { IngestionError, type ParsedDocument, type ParsedUnit, type VisualRegion } from '../types';

const MAX_PAGES = 2_000;
/** Pages with less text than this are checked for images (scans, diagrams). */
const SPARSE_TEXT_CHARS = 25;

/** The subset of the PDF.js API used here; injected so tests can use the Node build. */
export interface PdfJsLike {
  getDocument(options: Record<string, unknown>): { promise: Promise<PdfDocumentLike>; destroy(): Promise<void> };
  OPS: Record<string, number>;
}
interface PdfDocumentLike {
  numPages: number;
  getPage(n: number): Promise<PdfPageLike>;
}
interface PdfPageLike {
  getTextContent(): Promise<{ items: Array<{ str?: string; transform?: number[]; height?: number; hasEOL?: boolean }> }>;
  getOperatorList(): Promise<{ fnArray: number[] }>;
  cleanup(): void;
}

interface Line {
  text: string;
  y: number;
  size: number;
}

function linesOf(items: Array<{ str?: string; transform?: number[]; height?: number; hasEOL?: boolean }>): Line[] {
  const lines: Line[] = [];
  let current: Line | null = null;
  for (const item of items) {
    if (typeof item.str !== 'string') continue;
    const y = item.transform?.[5] ?? 0;
    const size = Math.abs(item.height ?? item.transform?.[3] ?? 0);
    if (current && Math.abs(current.y - y) > Math.max(2, size * 0.5)) {
      lines.push(current);
      current = null;
    }
    if (!current) current = { text: '', y, size };
    current.text += item.str;
    current.size = Math.max(current.size, size);
    if (item.hasEOL) {
      lines.push(current);
      current = null;
    }
  }
  if (current) lines.push(current);
  return lines.map((l) => ({ ...l, text: l.text.replace(/\s+/g, ' ').trim() })).filter((l) => l.text);
}

/**
 * PDF text extraction with page provenance using PDF.js. Rendering, scripts,
 * forms (XFA) and font loading are disabled: only the text layer and the
 * operator list (to detect image-only pages) are read.
 */
export async function parsePdf(bytes: Uint8Array, pdfjs: PdfJsLike, signal?: AbortSignal): Promise<ParsedDocument> {
  const task = pdfjs.getDocument({
    data: bytes.slice(),
    enableXfa: false,
    disableFontFace: true,
    useSystemFonts: false,
    isOffscreenCanvasSupported: false,
    isImageDecoderSupported: false,
    stopAtErrors: false,
    disableAutoFetch: true,
    disableStream: true,
    verbosity: 0,
  });
  let doc: PdfDocumentLike;
  try {
    doc = await task.promise;
  } catch (error) {
    const name = (error as { name?: string })?.name ?? '';
    if (name === 'PasswordException') throw new IngestionError('ENCRYPTED', 'This PDF is password-protected. Remove the password and upload it again.');
    throw new IngestionError('CORRUPTED', 'This PDF is damaged or not a valid PDF.');
  }
  try {
    if (doc.numPages > MAX_PAGES) throw new IngestionError('ARCHIVE_LIMIT', `PDFs with more than ${MAX_PAGES} pages are not supported.`);
    const imageOps = new Set(
      ['paintImageXObject', 'paintInlineImageXObject', 'paintImageMaskXObject', 'paintImageXObjectRepeat', 'paintInlineImageXObjectGroup']
        .map((name) => pdfjs.OPS[name])
        .filter((v): v is number => typeof v === 'number'),
    );
    const units: ParsedUnit[] = [];
    const warnings = new Set<string>();
    const visualRegions: VisualRegion[] = [];

    for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber += 1) {
      if (signal?.aborted) throw new IngestionError('CANCELLED', 'Processing was cancelled.');
      const page = await doc.getPage(pageNumber);
      const lines = linesOf((await page.getTextContent()).items);
      const textChars = lines.reduce((sum, l) => sum + l.text.length, 0);
      let hasImages = false;
      try {
        hasImages = (await page.getOperatorList()).fnArray.some((fn) => imageOps.has(fn));
      } catch {
        warnings.add('Some pages could not be fully inspected for images.');
      }
      page.cleanup();

      if (textChars < SPARSE_TEXT_CHARS) {
        if (hasImages) {
          visualRegions.push({ page: pageNumber, reason: 'Page appears to be a scanned image or diagram' });
          units.push({ kind: 'visual_placeholder', text: `[Page ${pageNumber} is an image or scan and requires visual extraction]`, page: pageNumber });
        } else if (textChars === 0) {
          warnings.add('Some pages are blank.');
        }
        if (textChars === 0) continue;
      } else if (hasImages) {
        visualRegions.push({ page: pageNumber, reason: 'Page contains images or diagrams that were not analysed' });
        warnings.add('Some pages contain images or diagrams that were not analysed.');
      }

      const sizes = lines.map((l) => l.size).sort((a, b) => a - b);
      const median = sizes[Math.floor(sizes.length / 2)] ?? 0;
      let paragraph: string[] = [];
      let previous: Line | null = null;
      const flush = () => {
        const joined = paragraph.join(' ').replace(/-\s+(?=[a-z])/g, '').trim();
        if (joined) units.push({ kind: 'paragraph', text: joined, page: pageNumber });
        paragraph = [];
      };
      for (const line of lines) {
        const isHeading = median > 0 && line.size >= median * 1.25 && line.text.length <= 120;
        if (isHeading) {
          flush();
          units.push({ kind: 'heading', level: line.size >= median * 1.6 ? 1 : 2, text: line.text, page: pageNumber });
          previous = line;
          continue;
        }
        const gap = previous ? Math.abs(previous.y - line.y) : 0;
        // Each sentence-like line in tightly set notes becomes its own paragraph when it ends a sentence.
        if (previous && (gap > line.size * 1.8 || /[.!?]$/.test(paragraph[paragraph.length - 1] ?? ''))) flush();
        paragraph.push(line.text);
        previous = line;
      }
      flush();
    }
    if (units.length === 0) {
      throw new IngestionError('EMPTY', 'This PDF has no extractable text (it may be a scanned document). Visual extraction will be added in a later phase.');
    }
    return {
      format: 'pdf',
      parserVersion: PIPELINE_VERSIONS.parser,
      units,
      pageCount: doc.numPages,
      warnings: [...warnings],
      visualRegions,
      requiresVisualExtraction: visualRegions.length > 0,
    };
  } finally {
    await task.destroy().catch(() => undefined);
  }
}
