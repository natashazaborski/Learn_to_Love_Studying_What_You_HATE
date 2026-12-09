import type { DocumentFormat } from '@study-coach/core';
import { parseDocumentBytes, parseNonPdf } from './parse';
import type { PdfJsLike } from './parsers/pdf';
import { IngestionError, type IngestionErrorCode, type ParsedDocument } from './types';

let pdfjsPromise: Promise<PdfJsLike> | null = null;

/** Loads PDF.js lazily (it is large) and points it at its bundled, same-origin worker. */
export function loadBrowserPdfjs(): Promise<PdfJsLike> {
  pdfjsPromise ??= (async () => {
    const [pdfjs, worker] = await Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]);
    pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
    return pdfjs as unknown as PdfJsLike;
  })();
  return pdfjsPromise;
}

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, { resolve: (doc: ParsedDocument) => void; reject: (error: Error) => void }>();

function getWorker(): Worker | null {
  if (typeof Worker === 'undefined') return null;
  if (!worker) {
    worker = new Worker(new URL('./parse.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (event: MessageEvent<{ id: number; ok: boolean; result?: ParsedDocument; error?: { code: IngestionErrorCode; message: string } }>) => {
      const entry = pending.get(event.data.id);
      if (!entry) return;
      pending.delete(event.data.id);
      if (event.data.ok && event.data.result) entry.resolve(event.data.result);
      else entry.reject(new IngestionError(event.data.error?.code ?? 'CORRUPTED', event.data.error?.message ?? 'The document could not be read.'));
    };
    worker.onerror = () => {
      for (const entry of pending.values()) entry.reject(new IngestionError('CORRUPTED', 'The document parser stopped unexpectedly.'));
      pending.clear();
      worker?.terminate();
      worker = null;
    };
  }
  return worker;
}

/**
 * Parses a document in the browser. PDFs use PDF.js (which runs in its own
 * worker); other formats run in our parse worker. Cancellation terminates the
 * worker so a runaway parse cannot keep the CPU busy.
 */
export function parseInBrowser(bytes: Uint8Array, format: DocumentFormat, signal?: AbortSignal): Promise<ParsedDocument> {
  if (format === 'pdf') return parseDocumentBytes(bytes, format, { loadPdfjs: loadBrowserPdfjs, ...(signal ? { signal } : {}) });
  const w = getWorker();
  if (!w) return Promise.resolve(parseNonPdf(bytes, format));
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new IngestionError('CANCELLED', 'Processing was cancelled.'));
    const id = nextId++;
    pending.set(id, { resolve, reject });
    signal?.addEventListener(
      'abort',
      () => {
        if (!pending.has(id)) return;
        pending.delete(id);
        worker?.terminate();
        worker = null;
        for (const entry of pending.values()) entry.reject(new IngestionError('CANCELLED', 'Processing was cancelled.'));
        pending.clear();
        reject(new IngestionError('CANCELLED', 'Processing was cancelled.'));
      },
      { once: true },
    );
    const copy = bytes.slice().buffer;
    w.postMessage({ id, format, bytes: copy }, [copy]);
  });
}
