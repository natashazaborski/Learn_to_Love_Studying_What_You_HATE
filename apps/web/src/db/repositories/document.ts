import {
  DocumentBlobSchema,
  LIMITS,
  SourceDocumentSchema,
  type DocumentFormat,
  type DocumentKind,
  type SourceDocument,
} from '@study-coach/core';
import { newId, nowIso, sha256Hex } from '../../lib/crypto';
import type { StudyCoachDB } from '../database';
import { RepositoryError, guard } from '../errors';

export interface SourceDocumentInput {
  courseId: string;
  title: string;
  fileName: string;
  mimeType: string;
  format: DocumentFormat;
  kind?: DocumentKind;
  data: ArrayBuffer;
}

export interface AddDocumentResult {
  document: SourceDocument;
  /** True when identical bytes were already stored for this course (no new records written). */
  deduplicated: boolean;
}

/**
 * Stores a source document's metadata and original bytes. Bytes go in the
 * separate `blobs` table so listing documents never loads binary data.
 * Identical content in the same course is deduplicated by SHA-256, which also
 * makes retried uploads idempotent. Original files never leave the device.
 */
export async function addSourceDocument(db: StudyCoachDB, input: SourceDocumentInput): Promise<AddDocumentResult> {
  if (input.data.byteLength > LIMITS.documentMaxBytes) {
    throw new RepositoryError('VALIDATION_FAILED', 'This file is larger than the maximum supported size.', {
      data: `Maximum size is ${Math.round(LIMITS.documentMaxBytes / (1024 * 1024))} MB.`,
    });
  }
  const contentHash = await sha256Hex(input.data);
  return guard(() =>
    db.transaction('rw', db.courses, db.documents, db.blobs, async () => {
      const course = await db.courses.get(input.courseId);
      if (!course) throw new RepositoryError('NOT_FOUND', 'Course not found.');

      const duplicate = await db.documents.where('[courseId+contentHash]').equals([input.courseId, contentHash]).first();
      if (duplicate) return { document: duplicate, deduplicated: true };

      const at = nowIso();
      const documentId = newId();
      const blobId = newId();
      const document = SourceDocumentSchema.parse({
        id: documentId,
        workspaceId: course.workspaceId,
        courseId: input.courseId,
        title: input.title,
        fileName: input.fileName,
        mimeType: input.mimeType,
        format: input.format,
        sizeBytes: input.data.byteLength,
        contentHash,
        kind: input.kind ?? 'unknown',
        classification: { source: 'default', confidence: 'low', reason: 'Not classified yet' },
        status: input.format === 'image' ? 'requires_visual_extraction' : 'uploaded',
        blobId,
        requiresVisualExtraction: input.format === 'image',
        visualRegions: input.format === 'image' ? [{ reason: 'Image file: text and diagrams need visual extraction (coming in a later phase)' }] : [],
        extractionWarnings: [],
        excludedFromScope: false,
        isSynthetic: course.isSynthetic,
        createdAt: at,
        updatedAt: at,
      });
      const blob = DocumentBlobSchema.parse({
        id: blobId,
        courseId: input.courseId,
        ownerType: 'document',
        ownerId: documentId,
        mimeType: input.mimeType,
        sizeBytes: input.data.byteLength,
        data: input.data,
        createdAt: at,
      });
      await db.blobs.add(blob);
      await db.documents.add(document);
      return { document, deduplicated: false };
    }),
  );
}

export function listDocuments(db: StudyCoachDB, courseId: string): Promise<SourceDocument[]> {
  return guard(() => db.documents.where('courseId').equals(courseId).sortBy('createdAt'));
}

export function getDocument(db: StudyCoachDB, documentId: string): Promise<SourceDocument | undefined> {
  return guard(() => db.documents.get(documentId));
}

export function getDocumentBytes(db: StudyCoachDB, documentId: string): Promise<ArrayBuffer | undefined> {
  return guard(async () => {
    const document = await db.documents.get(documentId);
    if (!document) return undefined;
    return (await db.blobs.get(document.blobId))?.data;
  });
}

export type DocumentPatch = Partial<
  Pick<
    SourceDocument,
    | 'title'
    | 'kind'
    | 'classification'
    | 'status'
    | 'extractionWarnings'
    | 'pageCount'
    | 'slideCount'
    | 'requiresVisualExtraction'
    | 'visualRegions'
    | 'excludedFromScope'
    | 'parserVersion'
    | 'chunkingVersion'
    | 'errorMessage'
  >
>;

export function updateDocument(db: StudyCoachDB, documentId: string, patch: DocumentPatch): Promise<SourceDocument> {
  return guard(() =>
    db.transaction('rw', db.documents, async () => {
      const existing = await db.documents.get(documentId);
      if (!existing) throw new RepositoryError('NOT_FOUND', 'Document not found.');
      const merged: Record<string, unknown> = { ...existing, ...patch, updatedAt: nowIso() };
      if (patch.errorMessage === '') delete merged.errorMessage;
      const updated = SourceDocumentSchema.parse(merged);
      await db.documents.put(updated);
      return updated;
    }),
  );
}

/** The student corrects the classification; it is never overwritten by later processing. */
export function setDocumentKindByStudent(db: StudyCoachDB, documentId: string, kind: DocumentKind): Promise<SourceDocument> {
  return updateDocument(db, documentId, { kind, classification: { source: 'student', confidence: 'high', reason: 'Set by you' } });
}

/**
 * Deletes a document with its blob, chunks, extraction candidates, exam
 * objectives and processing jobs atomically. Concepts are kept (they may hold
 * student edits or mastery); their references to this document are removed and
 * a warning is added so the coverage audit shows they lost a source.
 */
export function deleteDocument(db: StudyCoachDB, documentId: string): Promise<void> {
  return guard(() =>
    db.transaction(
      'rw',
      [db.documents, db.blobs, db.chunks, db.conceptCandidates, db.examObjectives, db.localJobs, db.concepts, db.searchIndexes],
      async () => {
        const existing = await db.documents.get(documentId);
        if (!existing) throw new RepositoryError('NOT_FOUND', 'Document not found.');
        await db.chunks.where('documentId').equals(documentId).delete();
        await db.blobs.where('ownerId').equals(documentId).delete();
        await db.conceptCandidates.where('documentId').equals(documentId).delete();
        await db.examObjectives.where('documentId').equals(documentId).delete();
        await db.localJobs.where('documentId').equals(documentId).delete();
        await db.searchIndexes.delete(existing.courseId);
        const at = nowIso();
        await db.concepts
          .where('courseId')
          .equals(existing.courseId)
          .modify((concept) => {
            const remaining = concept.sources.filter((s) => s.documentId !== documentId);
            if (remaining.length === concept.sources.length) return;
            concept.sources = remaining;
            if (remaining.length === 0 && !concept.extractionWarnings.includes(SOURCE_DELETED_WARNING)) {
              concept.extractionWarnings = [...concept.extractionWarnings, SOURCE_DELETED_WARNING];
            }
            concept.updatedAt = at;
          });
        await db.documents.delete(documentId);
      },
    ),
  );
}

export const SOURCE_DELETED_WARNING = 'Its source document was deleted.';
