import { describe, expect, it, vi } from 'vitest';
import {
  addSourceDocument,
  createCourse,
  createExam,
  deleteDocument,
  deleteExam,
  deleteProfile,
  getDocumentBytes,
  getProfile,
  listDocuments,
  listExams,
  saveProfile,
  updateDocument,
  updateExam,
  type ProfileInput,
} from './index';
import { openWorkspace } from '../test/helpers';

const bytes = (text: string) => new TextEncoder().encode(text).buffer as ArrayBuffer;

async function setup() {
  const ctx = await openWorkspace();
  const course = await createCourse(ctx.db, ctx.workspace.id, { title: 'Economics' });
  return { ...ctx, course };
}

describe('source document repository', () => {
  const input = (courseId: string, text = '# Lecture 1\nInflation') => ({
    courseId,
    title: 'Lecture 1',
    fileName: 'lecture-1.md',
    mimeType: 'text/markdown',
    kind: 'lecture' as const,
    data: bytes(text),
  });

  it('stores metadata and original bytes in separate tables', async () => {
    const { db, course } = await setup();
    const { document, deduplicated } = await addSourceDocument(db, input(course.id));
    expect(deduplicated).toBe(false);
    expect(document.contentHash).toMatch(/^[a-f0-9]{64}$/);
    expect('data' in document).toBe(false);
    const stored = await getDocumentBytes(db, document.id);
    expect(new TextDecoder().decode(stored)).toBe('# Lecture 1\nInflation');
    expect((await listDocuments(db, course.id)).map((d) => d.id)).toEqual([document.id]);
  });

  it('deduplicates identical bytes within a course so retries do not create duplicates', async () => {
    const { db, course } = await setup();
    const first = await addSourceDocument(db, input(course.id));
    const retry = await addSourceDocument(db, { ...input(course.id), title: 'Renamed' });
    expect(retry.deduplicated).toBe(true);
    expect(retry.document.id).toBe(first.document.id);
    expect(await db.documents.count()).toBe(1);
    expect(await db.blobs.count()).toBe(1);
  });

  it('refuses documents for a missing course and writes nothing', async () => {
    const { db } = await setup();
    await expect(addSourceDocument(db, input(crypto.randomUUID()))).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(await db.documents.count()).toBe(0);
    expect(await db.blobs.count()).toBe(0);
  });

  it('rolls back the blob when the metadata write fails (atomic transaction)', async () => {
    const { db, course } = await setup();
    const spy = vi.spyOn(db.documents, 'add').mockRejectedValueOnce(new Error('simulated failure'));
    await expect(addSourceDocument(db, input(course.id))).rejects.toMatchObject({ code: 'UNKNOWN' });
    spy.mockRestore();
    expect(await db.blobs.count()).toBe(0);
    expect(await db.documents.count()).toBe(0);
  });

  it('rejects unsafe filenames', async () => {
    const { db, course } = await setup();
    await expect(addSourceDocument(db, { ...input(course.id), fileName: '../../secrets.txt' })).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });
  });

  it('updates metadata and deletes a document with its blob and chunks', async () => {
    const { db, course } = await setup();
    const { document } = await addSourceDocument(db, input(course.id));
    const updated = await updateDocument(db, document.id, { kind: 'exam_scope', status: 'needs_review' });
    expect(updated).toMatchObject({ kind: 'exam_scope', status: 'needs_review' });
    await db.chunks.add({
      id: crypto.randomUUID(),
      courseId: course.id,
      documentId: document.id,
      ordinal: 0,
      text: 'Inflation',
      contentHash: 'a'.repeat(64),
      tokenEstimate: 3,
      createdAt: new Date().toISOString(),
    });
    await deleteDocument(db, document.id);
    expect(await db.documents.count()).toBe(0);
    expect(await db.blobs.count()).toBe(0);
    expect(await db.chunks.count()).toBe(0);
  });
});

describe('exam repository', () => {
  it('creates, updates and deletes exams with their dependent windows', async () => {
    const { db, course } = await setup();
    const exam = await createExam(db, {
      courseId: course.id,
      title: 'Midterm',
      scheduledAt: '2027-02-15T14:00:00.000Z',
      timeZone: 'America/Toronto',
    });
    expect(exam).toMatchObject({ status: 'upcoming', scopeNotes: '' });
    const updated = await updateExam(db, exam.id, { durationMinutes: 90 });
    expect(updated.durationMinutes).toBe(90);
    expect(await listExams(db, course.id)).toHaveLength(1);

    const at = new Date().toISOString();
    await db.availabilityWindows.add({
      id: crypto.randomUUID(),
      courseId: course.id,
      examId: exam.id,
      startsAt: '2027-02-10T10:00:00.000Z',
      endsAt: '2027-02-10T12:00:00.000Z',
      intensity: 'focused',
      createdAt: at,
      updatedAt: at,
    });
    await deleteExam(db, exam.id);
    expect(await db.exams.count()).toBe(0);
    expect(await db.availabilityWindows.count()).toBe(0);
  });

  it('rejects an invalid timezone and an exam for a missing course', async () => {
    const { db, course } = await setup();
    const base = { title: 'Final', scheduledAt: '2027-04-20T09:00:00.000Z' };
    await expect(createExam(db, { ...base, courseId: course.id, timeZone: 'Nowhere/Land' })).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });
    await expect(createExam(db, { ...base, courseId: crypto.randomUUID(), timeZone: 'UTC' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('learning profile repository', () => {
  const profileInput = (labels: string[]): ProfileInput => ({
    interests: labels.map((label) => ({
      id: crypto.randomUUID(),
      label,
      intensity: 'moderate',
      knowledgeLevel: 'unknown',
      approvedExampleContexts: [],
      provenance: 'user',
      confirmed: true,
    })),
    preferences: [],
    excludedTopics: [],
    goals: [],
    personalizationEnabled: true,
    source: 'manual',
  });

  it('creates one profile per workspace and updates it in place', async () => {
    const { db, workspace } = await openWorkspace();
    const created = await saveProfile(db, workspace.id, profileInput(['Gymnastics']));
    const updated = await saveProfile(db, workspace.id, profileInput(['Gymnastics', 'Startups']));
    expect(updated.id).toBe(created.id);
    expect(updated.createdAt).toBe(created.createdAt);
    expect(updated.interests.map((i) => i.label)).toEqual(['Gymnastics', 'Startups']);
    expect(await db.profiles.count()).toBe(1);
    expect(await getProfile(db, workspace.id)).toEqual(updated);
    expect(await deleteProfile(db, workspace.id)).toBe(1);
    expect(await getProfile(db, workspace.id)).toBeUndefined();
  });

  it('validates interests and requires an existing workspace', async () => {
    const { db, workspace } = await openWorkspace();
    await expect(saveProfile(db, workspace.id, profileInput(['']))).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(saveProfile(db, crypto.randomUUID(), profileInput(['AI']))).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});
