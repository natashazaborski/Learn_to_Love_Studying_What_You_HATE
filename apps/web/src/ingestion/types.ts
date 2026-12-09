import type { DocumentFormat } from '@study-coach/core';

/** One structural unit of extracted text, in reading order. */
export interface ParsedUnit {
  kind: 'heading' | 'paragraph' | 'list_item' | 'table' | 'speaker_notes' | 'visual_placeholder';
  text: string;
  /** Heading level (1 = top). */
  level?: number;
  page?: number;
  slide?: number;
}

export interface VisualRegion {
  page?: number;
  slide?: number;
  reason: string;
}

/** Output of a local parser. Contains only extracted text and provenance, never executable content. */
export interface ParsedDocument {
  format: DocumentFormat;
  parserVersion: string;
  units: ParsedUnit[];
  pageCount?: number;
  slideCount?: number;
  /** Human-readable limitations (tables flattened, equations, images not analysed, …). */
  warnings: string[];
  visualRegions: VisualRegion[];
  /** True when some content can only be recovered by visual extraction (Phase 04). */
  requiresVisualExtraction: boolean;
}

export type IngestionErrorCode =
  | 'UNSUPPORTED_FORMAT'
  | 'TOO_LARGE'
  | 'CORRUPTED'
  | 'ENCRYPTED'
  | 'ARCHIVE_LIMIT'
  | 'EMPTY'
  | 'CANCELLED';

/** A parsing failure with a student-presentable message. */
export class IngestionError extends Error {
  constructor(
    readonly code: IngestionErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'IngestionError';
  }
}
