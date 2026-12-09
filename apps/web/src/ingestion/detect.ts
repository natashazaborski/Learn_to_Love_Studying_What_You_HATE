import { LIMITS, type DocumentFormat } from '@study-coach/core';

export type DetectionResult =
  | { ok: true; format: DocumentFormat; mimeType: string }
  | { ok: false; reason: string };

/** Clear explanations for formats we do not process, instead of pretending they worked. */
const UNSUPPORTED_EXPLANATIONS: Record<string, string> = {
  doc: 'Word 97–2003 (.doc) files are not supported. Save it as .docx or PDF and upload again.',
  ppt: 'PowerPoint 97–2003 (.ppt) files are not supported. Save it as .pptx or PDF and upload again.',
  xls: 'Spreadsheets are not supported yet.',
  xlsx: 'Spreadsheets are not supported yet.',
  rtf: 'Rich Text (.rtf) files are not supported. Save as .docx, PDF or .txt.',
  odt: 'OpenDocument text (.odt) is not supported yet. Save as .docx or PDF.',
  odp: 'OpenDocument presentations (.odp) are not supported yet. Save as .pptx or PDF.',
  pages: 'Apple Pages files are not supported. Export to PDF or .docx.',
  key: 'Apple Keynote files are not supported. Export to PDF or .pptx.',
  epub: 'E-books (.epub) are not supported yet. Export a chapter to PDF.',
  heic: 'HEIC photos are not supported. Convert to JPEG or PNG.',
  zip: 'ZIP archives are not accepted. Upload the documents individually.',
};

const EXTENSION_FORMATS: Record<string, DocumentFormat> = {
  pdf: 'pdf',
  pptx: 'pptx',
  docx: 'docx',
  md: 'markdown',
  markdown: 'markdown',
  txt: 'text',
  text: 'text',
  png: 'image',
  jpg: 'image',
  jpeg: 'image',
  webp: 'image',
};

const MIME_FOR: Record<DocumentFormat, string> = {
  pdf: 'application/pdf',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  markdown: 'text/markdown',
  text: 'text/plain',
  image: 'image/png',
};

function startsWith(bytes: Uint8Array, signature: number[]): boolean {
  return signature.every((byte, i) => bytes[i] === byte);
}

/** Returns a safe display filename (strips paths, control and reserved characters). */
export function sanitizeFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? 'document';
  const cleaned = [...base]
    .filter((ch) => ch.charCodeAt(0) >= 32)
    .join('')
    .replace(/[:*?"<>|]/g, '_')
    .trim()
    .slice(0, LIMITS.fileNameMax);
  return cleaned && cleaned !== '.' && cleaned !== '..' ? cleaned : 'document';
}

/**
 * Determines the format from extension AND content signature. A file whose
 * bytes do not match its extension is rejected (e.g. an executable renamed .pdf).
 */
export function detectFormat(fileName: string, bytes: Uint8Array): DetectionResult {
  const ext = fileName.toLowerCase().split('.').pop() ?? '';
  if (bytes.byteLength === 0) return { ok: false, reason: 'The file is empty.' };
  if (bytes.byteLength > LIMITS.documentMaxBytes) {
    return { ok: false, reason: `The file is larger than ${Math.round(LIMITS.documentMaxBytes / (1024 * 1024))} MB.` };
  }
  if (UNSUPPORTED_EXPLANATIONS[ext]) return { ok: false, reason: UNSUPPORTED_EXPLANATIONS[ext] };
  const format = EXTENSION_FORMATS[ext];
  if (!format) return { ok: false, reason: `Files of type “.${ext || '?'}” are not supported. Upload PDF, PPTX, DOCX, Markdown, text or image files.` };

  const zip = startsWith(bytes, [0x50, 0x4b, 0x03, 0x04]);
  switch (format) {
    case 'pdf':
      // The header may follow a little leading junk; PDF readers search the first 1 KB.
      if (!new TextDecoder('latin1').decode(bytes.subarray(0, 1024)).includes('%PDF-')) {
        return { ok: false, reason: 'This file does not look like a valid PDF.' };
      }
      break;
    case 'pptx':
    case 'docx':
      if (!zip) return { ok: false, reason: `This file does not look like a valid .${ext} document.` };
      break;
    case 'image': {
      const png = startsWith(bytes, [0x89, 0x50, 0x4e, 0x47]);
      const jpeg = startsWith(bytes, [0xff, 0xd8, 0xff]);
      const webp = startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && new TextDecoder('latin1').decode(bytes.subarray(8, 12)) === 'WEBP';
      if (!png && !jpeg && !webp) return { ok: false, reason: 'This file does not look like a valid PNG, JPEG or WebP image.' };
      return { ok: true, format, mimeType: png ? 'image/png' : jpeg ? 'image/jpeg' : 'image/webp' };
    }
    case 'markdown':
    case 'text':
      if (zip || startsWith(bytes, [0x25, 0x50, 0x44, 0x46])) return { ok: false, reason: 'This file is not plain text.' };
      if (looksBinary(bytes)) return { ok: false, reason: 'This file contains binary data and is not plain text.' };
      break;
  }
  return { ok: true, format, mimeType: MIME_FOR[format] };
}

function looksBinary(bytes: Uint8Array): boolean {
  const sample = bytes.subarray(0, 8192);
  // UTF-16 text legitimately contains NUL bytes; it is detected by its BOM.
  if (startsWith(sample, [0xff, 0xfe]) || startsWith(sample, [0xfe, 0xff])) return false;
  let suspicious = 0;
  for (const byte of sample) {
    if (byte === 0) return true;
    if (byte < 8 || (byte > 13 && byte < 32 && byte !== 27)) suspicious += 1;
  }
  return suspicious / Math.max(sample.length, 1) > 0.1;
}

/** Decodes text with BOM detection; invalid UTF-8 sequences become replacement characters. */
export function decodeText(bytes: Uint8Array): string {
  if (startsWith(bytes, [0xff, 0xfe])) return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  if (startsWith(bytes, [0xfe, 0xff])) return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  const start = startsWith(bytes, [0xef, 0xbb, 0xbf]) ? 3 : 0;
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(start));
}
