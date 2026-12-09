import {
  DocumentBlobSchema,
  LIMITS,
  SourceDocumentSchema,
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
  kind: DocumentKind;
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
 * makes retried uploads idempotent.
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
        sizeBytes: input.data.byteLength,
        contentHash,
        kind: input.kind,
        status: 'stored',
        blobId,
        extractionWarnings: [],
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

export function updateDocument(
  db: StudyCoachDB,
  documentId: string,
  patch: Partial<Pick<SourceDocument, 'title' | 'kind' | 'status' | 'extractionWarnings' | 'pageCount'>>,
): Promise<SourceDocument> {
  return guard(() =>
    db.transaction('rw', db.documents, async () => {
      const existing = await db.documents.get(documentId);
      if (!existing) throw new RepositoryError('NOT_FOUND', 'Document not found.');
      const updated = SourceDocumentSchema.parse({ ...existing, ...patch, updatedAt: nowIso() });
      await db.documents.put(updated);
      return updated;
    }),
  );
}

/** Deletes a document with its blob and chunks atomically. */
export function deleteDocument(db: StudyCoachDB, documentId: string): Promise<void> {
  return guard(() =>
    db.transaction('rw', db.documents, db.blobs, db.chunks, async () => {
      const existing = await db.documents.get(documentId);
      if (!existing) throw new RepositoryError('NOT_FOUND', 'Document not found.');
      await db.chunks.where('documentId').equals(documentId).delete();
      await db.blobs.where('ownerId').equals(documentId).delete();
      await db.documents.delete(documentId);
    }),
  );
}
