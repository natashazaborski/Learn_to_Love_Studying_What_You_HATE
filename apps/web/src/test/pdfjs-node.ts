import type { PdfJsLike } from '../ingestion/parsers/pdf';

/** PDF.js legacy build for Node-based tests (resolved from the web package). */
export const loadNodePdfjs = async (): Promise<PdfJsLike> => (await import('pdfjs-dist/legacy/build/pdf.mjs')) as unknown as PdfJsLike;
