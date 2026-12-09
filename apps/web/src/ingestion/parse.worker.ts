/// <reference lib="webworker" />
/**
 * Parses DOCX, PPTX, Markdown and text off the main thread so large files do
 * not freeze the page. Receives bytes, returns extracted text structure only.
 */
import type { DocumentFormat } from '@study-coach/core';
import { parseNonPdf } from './parse';
import { IngestionError } from './types';

interface ParseRequest {
  id: number;
  format: Exclude<DocumentFormat, 'pdf'>;
  bytes: ArrayBuffer;
}

self.onmessage = (event: MessageEvent<ParseRequest>) => {
  const { id, format, bytes } = event.data;
  try {
    const result = parseNonPdf(new Uint8Array(bytes), format);
    self.postMessage({ id, ok: true, result });
  } catch (error) {
    const known = error instanceof IngestionError;
    self.postMessage({
      id,
      ok: false,
      error: { code: known ? error.code : 'CORRUPTED', message: known ? error.message : 'The document could not be read.' },
    });
  }
};
