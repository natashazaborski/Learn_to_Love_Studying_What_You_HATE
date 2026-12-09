import { describe, expect, it, vi } from 'vitest';
import {
  EMPTY_PROFILE_CONTENT,
  addSourceDocument,
  approveDraft,
  approveProfile,
  createCourse,
  createExam,
  createProfileDraft,
  deleteDocument,
  deleteExam,
  deleteProfile,
  editProfile,
  getActiveDraft,
  getDocumentBytes,
  getProfile,
  listAvailability,
  listDocuments,
  listExams,
  recoverInterruptedDrafts,
  replaceAvailability,
  saveDraftProposal,
  setDocumentKindByStudent,
  updateDocument,
  updateExam,
  weeklyStudyMinutes,
} from './index';
import type { ProfileContent } from '@study-coach/core';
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
    format: 'markdown' as const,
    data: bytes(text),
  });

  it('stores metadata and original bytes in separate tables', async () => {
    const { db, course } = await setup();
    const { document, deduplicated } = await addSourceDocument(db, input(course.id));
    expect(deduplicated).toBe(false);
    expect(document).toMatchObject({ status: 'uploaded', kind: 'unknown', format: 'markdown', requiresVisualExtraction: false });
    expect(document.contentHash).toMatch(/^[a-f0-9]{64}$/);
    expect('data' in document).toBe(false);
    expect(new TextDecoder().decode(await getDocumentBytes(db, document.id))).toBe('# Lecture 1\nInflation');
    expect((await listDocuments(db, course.id)).map((d) => d.id)).toEqual([document.id]);
  });

  it('marks image uploads as requiring visual extraction instead of pretending to read them', async () => {
    const { db, course } = await setup();
    const { document } = await addSourceDocument(db, { ...input(course.id), fileName: 'scan.png', mimeType: 'image/png', format: 'image' });
    expect(document).toMatchObject({ status: 'requires_visual_extraction', requiresVisualExtraction: true });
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
    await expect(addSourceDocument(db, { ...input(course.id), fileName: '../../secrets.txt' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('records a student classification so processing never overrides it', async () => {
    const { db, course } = await setup();
    const { document } = await addSourceDocument(db, input(course.id));
    const updated = await setDocumentKindByStudent(db, document.id, 'exam_outline');
    expect(updated.classification).toMatchObject({ source: 'student', confidence: 'high' });
  });

  it('deletes a document with its blob, chunks and candidates but keeps concepts with a note', async () => {
    const { db, course } = await setup();
    const { document } = await addSourceDocument(db, input(course.id));
    await updateDocument(db, document.id, { kind: 'exam_outline', status: 'partially_processed' });
    const at = new Date().toISOString();
    const chunkId = crypto.randomUUID();
    await db.chunks.add({
      id: chunkId,
      courseId: course.id,
      documentId: document.id,
      ordinal: 0,
      text: 'Inflation',
      contentHash: 'a'.repeat(64),
      headingPath: [],
      tokenEstimate: 3,
      contentKind: 'content',
      status: 'extracted',
      coverage: 'contributed',
      conceptIds: [],
      warnings: [],
      parserVersion: '2.0.0',
      chunkingVersion: '2.0.0',
      createdAt: at,
      updatedAt: at,
    });
    const conceptId = crypto.randomUUID();
    await db.concepts.add({
      id: conceptId,
      courseId: course.id,
      title: 'Inflation',
      normalizedTitle: 'inflation',
      aliases: [],
      topic: '',
      canonicalDefinition: 'x',
      plainSummary: '',
      learningObjectives: [],
      facts: [],
      keyTerms: [],
      formulas: [],
      examples: [],
      sources: [{ documentId: document.id, chunkId, excerpt: 'Inflation' }],
      prerequisiteCandidates: [],
      relatedCandidates: [],
      examRelevance: 'UNKNOWN',
      examRelevanceEvidence: [],
      priorityReason: '',
      complexity: 2,
      estimatedMinutes: 10,
      assessmentFormats: [],
      requiresVisuals: false,
      mechanismTags: [],
      extractionWarnings: [],
      conflicts: [],
      reviewStatus: 'unreviewed',
      origin: 'extracted',
      studentEditedFields: [],
      mergedFromIds: [],
      isSynthetic: false,
      createdAt: at,
      updatedAt: at,
    });
    await deleteDocument(db, document.id);
    expect(await db.documents.count()).toBe(0);
    expect(await db.blobs.count()).toBe(0);
    expect(await db.chunks.count()).toBe(0);
    const concept = await db.concepts.get(conceptId);
    expect(concept?.sources).toEqual([]);
    expect(concept?.extractionWarnings).toContain('Its source document was deleted.');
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
      formats: ['MULTIPLE_CHOICE', 'DIAGRAMS'],
      weightPercent: 30,
    });
    expect(exam).toMatchObject({ status: 'upcoming', scopeNotes: '', formats: ['MULTIPLE_CHOICE', 'DIAGRAMS'], weightPercent: 30 });
    const updated = await updateExam(db, exam.id, { durationMinutes: 90, weightPercent: undefined });
    expect(updated.durationMinutes).toBe(90);
    expect(updated.weightPercent).toBeUndefined();
    expect(await listExams(db, course.id)).toHaveLength(1);

    const windows = await replaceAvailability(db, exam.id, [
      { kind: 'recurring', dayOfWeek: 1, startTime: '18:00', endTime: '20:00' },
      { kind: 'recurring', dayOfWeek: 6, startTime: '09:00', endTime: '12:30' },
    ]);
    expect(weeklyStudyMinutes(windows)).toBe(330);
    expect(await listAvailability(db, exam.id)).toHaveLength(2);
    await deleteExam(db, exam.id);
    expect(await db.exams.count()).toBe(0);
    expect(await db.availabilityWindows.count()).toBe(0);
  });

  it('validates time zones, missing courses and inverted study windows', async () => {
    const { db, course } = await setup();
    const base = { title: 'Final', scheduledAt: '2027-04-20T09:00:00.000Z' };
    await expect(createExam(db, { ...base, courseId: course.id, timeZone: 'Nowhere/Land' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(createExam(db, { ...base, courseId: crypto.randomUUID(), timeZone: 'UTC' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    const exam = await createExam(db, { ...base, courseId: course.id, timeZone: 'UTC' });
    await expect(replaceAvailability(db, exam.id, [{ kind: 'recurring', dayOfWeek: 2, startTime: '20:00', endTime: '19:00' }])).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });
  });
});

describe('learning profile and drafts', () => {
  const content = (names: string[]): ProfileContent => ({
    ...EMPTY_PROFILE_CONTENT,
    interests: names.map((name) => ({
      id: crypto.randomUUID(),
      name,
      description: '',
      category: 'other',
      importance: 3,
      familiarity: 'unknown',
      vocabulary: [],
      examples: [],
      relatedInterestIds: [],
      structuralThemes: [],
      approvedForPersonalization: true,
      provenance: 'student_stated',
    })),
  });

  it('versions every approved change and requires confirmation before replacing a profile', async () => {
    const { db, workspace } = await openWorkspace();
    const v1 = await approveProfile(db, workspace.id, { content: content(['Gymnastics']), source: 'manual', expectedVersion: 0, confirmOverwrite: false });
    expect(v1).toMatchObject({ version: 1, approvalStatus: 'approved' });
    await expect(approveProfile(db, workspace.id, { content: content(['Startups']), source: 'manual', expectedVersion: 1, confirmOverwrite: false })).rejects.toMatchObject({
      code: 'CONFIRMATION_REQUIRED',
    });
    expect((await getProfile(db, workspace.id))?.interests.map((i) => i.name)).toEqual(['Gymnastics']);
    const v2 = await approveProfile(db, workspace.id, { content: content(['Startups']), source: 'manual', expectedVersion: 1, confirmOverwrite: true });
    expect(v2.version).toBe(2);
    expect(v2.id).toBe(v1.id);
  });

  it('rejects a stale review instead of overwriting a newer profile', async () => {
    const { db, workspace } = await openWorkspace();
    await approveProfile(db, workspace.id, { content: content(['A']), source: 'manual', expectedVersion: 0, confirmOverwrite: false });
    await expect(approveProfile(db, workspace.id, { content: content(['B']), source: 'manual', expectedVersion: 0, confirmOverwrite: true })).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(editProfile(db, workspace.id, 7, { summary: 'x' })).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('applies student edits (removing interests, exclusions, turning personalization off) as new versions', async () => {
    const { db, workspace } = await openWorkspace();
    const v1 = await approveProfile(db, workspace.id, { content: content(['AI', 'Gymnastics']), source: 'manual', expectedVersion: 0, confirmOverwrite: false });
    const v2 = await editProfile(db, workspace.id, 1, { interests: v1.interests.filter((i) => i.name !== 'AI'), personalizationExclusions: ['politics'], personalizationEnabled: false });
    expect(v2).toMatchObject({ version: 2, personalizationEnabled: false, personalizationExclusions: ['politics'] });
    expect(v2.interests.map((i) => i.name)).toEqual(['Gymnastics']);
    expect(await deleteProfile(db, workspace.id)).toBe(1);
  });

  it('keeps AI proposals in a draft until approval, and approves atomically', async () => {
    const { db, workspace } = await openWorkspace();
    const draft = await createProfileDraft(db, workspace.id, { source: 'imported', markdown: '# Interests\n- AI' });
    expect(await getProfile(db, workspace.id)).toBeUndefined();
    await saveDraftProposal(db, draft.id, content(['AI']), { kind: 'model', provider: 'mock', model: 'mock/synthetic-v1', promptVersion: 'p@1', schemaVersion: 1 });
    expect((await getActiveDraft(db, workspace.id))?.status).toBe('ready_for_review');
    const profile = await approveDraft(db, draft.id, { content: content(['AI', 'Edited by me']), confirmOverwrite: false });
    expect(profile.interests.map((i) => i.name)).toEqual(['AI', 'Edited by me']);
    expect(profile.rawProfileMarkdown).toBe('# Interests\n- AI');
    expect((await db.profileDrafts.get(draft.id))?.status).toBe('approved');
    await expect(approveDraft(db, draft.id, { content: content(['x']), confirmOverwrite: true })).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('marks drafts interrupted mid-normalization as failed so they can be retried', async () => {
    const { db, workspace } = await openWorkspace();
    const draft = await createProfileDraft(db, workspace.id, { source: 'interview', answers: [{ questionId: 'q', question: 'Q?', answer: 'A' }] });
    await db.profileDrafts.update(draft.id, { status: 'normalizing', updatedAt: new Date(Date.now() - 10 * 60_000).toISOString() });
    expect(await recoverInterruptedDrafts(db, workspace.id)).toBe(1);
    expect((await db.profileDrafts.get(draft.id))?.status).toBe('failed');
  });

  it('validates interests and requires an existing workspace', async () => {
    const { db, workspace } = await openWorkspace();
    await expect(approveProfile(db, workspace.id, { content: content(['']), source: 'manual', expectedVersion: 0, confirmOverwrite: false })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(approveProfile(db, crypto.randomUUID(), { content: content(['AI']), source: 'manual', expectedVersion: 0, confirmOverwrite: false })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});
