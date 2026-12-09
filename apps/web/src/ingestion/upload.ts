import { addSourceDocument, enqueueJob, listJobs, requestJobCancel, type StudyCoachDB } from '../db';
import { detectFormat, sanitizeFileName } from './detect';
import { announceJobs } from './pipeline/runner';

export interface UploadInput {
  name: string;
  bytes: Uint8Array;
}

export type UploadOutcome =
  | { fileName: string; status: 'queued'; documentId: string }
  | { fileName: string; status: 'duplicate'; documentId: string }
  | { fileName: string; status: 'rejected'; reason: string };

const titleFromFileName = (name: string) => name.replace(/\.[a-z0-9]+$/i, '').replace(/[_-]+/g, ' ').trim() || name;

/**
 * Validates and stores uploaded files locally, then queues processing.
 * Files that fail validation are rejected with a reason; identical files are
 * detected by content hash and not stored twice.
 */
export async function uploadFiles(db: StudyCoachDB, courseId: string, files: UploadInput[]): Promise<UploadOutcome[]> {
  const outcomes: UploadOutcome[] = [];
  for (const file of files) {
    const fileName = sanitizeFileName(file.name);
    const detection = detectFormat(fileName, file.bytes);
    if (!detection.ok) {
      outcomes.push({ fileName, status: 'rejected', reason: detection.reason });
      continue;
    }
    try {
      const data = file.bytes.buffer.slice(file.bytes.byteOffset, file.bytes.byteOffset + file.bytes.byteLength) as ArrayBuffer;
      const { document, deduplicated } = await addSourceDocument(db, {
        courseId,
        title: titleFromFileName(fileName).slice(0, 200),
        fileName,
        mimeType: detection.mimeType,
        format: detection.format,
        data,
      });
      if (deduplicated) {
        outcomes.push({ fileName, status: 'duplicate', documentId: document.id });
        continue;
      }
      await enqueueJob(db, { type: 'document.process', courseId, documentId: document.id, idempotencyKey: `doc:${document.id}` });
      outcomes.push({ fileName, status: 'queued', documentId: document.id });
    } catch (error) {
      outcomes.push({ fileName, status: 'rejected', reason: error instanceof Error ? error.message : 'The file could not be stored.' });
    }
  }
  announceJobs();
  return outcomes;
}

/** Retries a failed, cancelled or partially processed document from where it stopped. */
export async function retryDocument(db: StudyCoachDB, courseId: string, documentId: string, restart = false): Promise<void> {
  if (restart) {
    await db.chunks.where('documentId').equals(documentId).modify((chunk) => {
      if (chunk.status === 'failed') chunk.status = 'pending';
    });
  } else {
    // Failed chunks get another chance on retry.
    await db.chunks.where('documentId').equals(documentId).filter((c) => c.status === 'failed').modify({ status: 'pending', coverage: 'pending' });
  }
  await enqueueJob(db, { type: 'document.process', courseId, documentId, idempotencyKey: `doc:${documentId}`, requeueIfFinished: true, restart });
  announceJobs();
}

/** Requests cancellation of a document's processing. Stored content and finished stages are kept. */
export async function cancelDocument(db: StudyCoachDB, courseId: string, documentId: string): Promise<void> {
  const job = (await listJobs(db, courseId)).find((j) => j.documentId === documentId);
  if (job) await requestJobCancel(db, job.id);
  announceJobs();
}

/** Re-runs the course graph (after edits to classification, scope or documents). */
export async function rebuildCourseGraph(db: StudyCoachDB, courseId: string): Promise<void> {
  await enqueueJob(db, { type: 'course.build_graph', courseId, idempotencyKey: `graph:${courseId}`, requeueIfFinished: true, restart: true });
  announceJobs();
}
