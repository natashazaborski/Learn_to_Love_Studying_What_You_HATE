import { PIPELINE_VERSIONS, type DocumentFormat } from '@study-coach/core';
import { parseDocx } from './parsers/docx';
import { parseMarkdown } from './parsers/markdown';
import { parsePdf, type PdfJsLike } from './parsers/pdf';
import { parsePptx } from './parsers/pptx';
import { parseText } from './parsers/text';
import { IngestionError, type ParsedDocument } from './types';

/** Parses formats that need no PDF engine. Safe to run inside a Web Worker. */
export function parseNonPdf(bytes: Uint8Array, format: Exclude<DocumentFormat, 'pdf'>): ParsedDocument {
  switch (format) {
    case 'docx':
      return parseDocx(bytes);
    case 'pptx':
      return parsePptx(bytes);
    case 'markdown':
      return parseMarkdown(bytes);
    case 'text':
      return parseText(bytes);
    case 'image':
      return {
        format: 'image',
        parserVersion: PIPELINE_VERSIONS.parser,
        units: [{ kind: 'visual_placeholder', text: '[Image file: its content requires visual extraction]' }],
        warnings: ['Images are stored but their content is not analysed until visual extraction is available.'],
        visualRegions: [{ reason: 'Image file' }],
        requiresVisualExtraction: true,
      };
  }
}

export async function parseDocumentBytes(
  bytes: Uint8Array,
  format: DocumentFormat,
  deps: { loadPdfjs: () => Promise<PdfJsLike>; signal?: AbortSignal },
): Promise<ParsedDocument> {
  if (deps.signal?.aborted) throw new IngestionError('CANCELLED', 'Processing was cancelled.');
  if (format === 'pdf') return parsePdf(bytes, await deps.loadPdfjs(), deps.signal);
  return parseNonPdf(bytes, format);
}
