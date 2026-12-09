import { describe, expect, it, vi } from 'vitest';
import { COURSE_SCOPED_TABLES, createCourse, deleteCourse, getCourse, importSyntheticDemo, listCourses, updateCourse } from './index';
import { RepositoryError } from './errors';
import { openWorkspace } from '../test/helpers';

describe('course repository', () => {
  it('creates, lists and reads courses', async () => {
    const { db, workspace } = await openWorkspace();
    const course = await createCourse(db, workspace.id, { title: '  Macroeconomics ', description: 'ECON 102' });
    expect(course).toMatchObject({ title: 'Macroeconomics', description: 'ECON 102', workspaceId: workspace.id, isSynthetic: false });
    expect(await getCourse(db, course.id)).toEqual(course);
    expect((await listCourses(db, workspace.id)).map((c) => c.id)).toEqual([course.id]);
  });

  it('edits title and description and bumps updatedAt', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-01T10:00:00Z'), toFake: ['Date'] });
    try {
      const { db, workspace } = await openWorkspace();
      const course = await createCourse(db, workspace.id, { title: 'Biology' });
      vi.setSystemTime(new Date('2026-12-02T10:00:00Z'));
      const updated = await updateCourse(db, course.id, { title: 'Cell Biology', description: 'BIO 130' });
      expect(updated).toMatchObject({ id: course.id, title: 'Cell Biology', description: 'BIO 130', createdAt: course.createdAt });
      expect(updated.updatedAt).toBe('2026-12-02T10:00:00.000Z');
      expect(await getCourse(db, course.id)).toEqual(updated);
    } finally {
      vi.useRealTimers();
    }
  });

  it('returns field-level validation errors and writes nothing for invalid input', async () => {
    const { db, workspace } = await openWorkspace();
    const error = await createCourse(db, workspace.id, { title: '   ' }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RepositoryError);
    expect(error).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect((error as RepositoryError).fieldErrors.title).toBeTruthy();
    expect(await db.courses.count()).toBe(0);
  });

  it('makes creation idempotent when a retry reuses the same id, and rejects a conflicting reuse', async () => {
    const { db, workspace } = await openWorkspace();
    const id = crypto.randomUUID();
    const first = await createCourse(db, workspace.id, { id, title: 'Statistics' });
    const retry = await createCourse(db, workspace.id, { id, title: 'Statistics' });
    expect(retry).toEqual(first);
    expect(await db.courses.count()).toBe(1);
    await expect(createCourse(db, workspace.id, { id, title: 'Different' })).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('prevents orphaned courses by requiring an existing workspace', async () => {
    const { db } = await openWorkspace();
    await expect(createCourse(db, crypto.randomUUID(), { title: 'Orphan' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(await db.courses.count()).toBe(0);
  });

  it('reports NOT_FOUND when editing or deleting a missing course', async () => {
    const { db } = await openWorkspace();
    await expect(updateCourse(db, crypto.randomUUID(), { title: 'x' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(deleteCourse(db, crypto.randomUUID())).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('deletes a course together with every record it owns, leaving other courses intact', async () => {
    const { db, workspace } = await openWorkspace();
    await importSyntheticDemo(db, workspace.id);
    const demoCourse = (await listCourses(db, workspace.id))[0]!;
    const other = await createCourse(db, workspace.id, { title: 'Keep me' });
    expect(await db.concepts.where('courseId').equals(demoCourse.id).count()).toBeGreaterThan(0);

    const { deletedRecords } = await deleteCourse(db, demoCourse.id);
    expect(deletedRecords).toBeGreaterThan(10);
    for (const table of COURSE_SCOPED_TABLES) {
      expect(await db.table(table).where('courseId').equals(demoCourse.id).count(), table).toBe(0);
    }
    expect(await getCourse(db, other.id)).toEqual(other);
  });

  it('maps a full disk to a quota error and leaves no partial write', async () => {
    const { db, workspace } = await openWorkspace();
    const spy = vi.spyOn(db.courses, 'add').mockRejectedValueOnce(new DOMException('Disk full', 'QuotaExceededError'));
    await expect(createCourse(db, workspace.id, { title: 'Large' })).rejects.toMatchObject({ code: 'STORAGE_QUOTA_EXCEEDED' });
    spy.mockRestore();
    expect(await db.courses.count()).toBe(0);
  });
});
