import { CourseSchema, type Course } from '@study-coach/core';
import { newId, nowIso } from '../../lib/crypto';
import { COURSE_SCOPED_TABLES, type StudyCoachDB } from '../database';
import { RepositoryError, guard } from '../errors';
import { requireWorkspace } from './workspace';

export interface CourseInput {
  title: string;
  description?: string;
  courseCode?: string;
  instructor?: string;
  selfConfidence?: number | null;
  /**
   * Optional client-generated id. Supplying the same id on a retry makes
   * creation idempotent instead of producing a duplicate course.
   */
  id?: string;
  isSynthetic?: boolean;
}

export function createCourse(db: StudyCoachDB, workspaceId: string, input: CourseInput): Promise<Course> {
  return guard(() =>
    db.transaction('rw', db.workspaces, db.courses, async () => {
      await requireWorkspace(db, workspaceId);
      const at = nowIso();
      const course = CourseSchema.parse({
        id: input.id ?? newId(),
        workspaceId,
        title: input.title,
        description: input.description ?? '',
        ...(input.courseCode?.trim() ? { courseCode: input.courseCode.trim() } : {}),
        ...(input.instructor?.trim() ? { instructor: input.instructor.trim() } : {}),
        selfConfidence: input.selfConfidence ?? null,
        isSynthetic: input.isSynthetic ?? false,
        createdAt: at,
        updatedAt: at,
      });
      const existing = await db.courses.get(course.id);
      if (existing) {
        const sameContent =
          existing.workspaceId === course.workspaceId &&
          existing.title === course.title &&
          existing.description === course.description;
        if (sameContent) return existing;
        throw new RepositoryError('CONFLICT', 'A different course already uses this identifier.');
      }
      await db.courses.add(course);
      return course;
    }),
  );
}

export function listCourses(db: StudyCoachDB, workspaceId: string): Promise<Course[]> {
  return guard(async () => {
    const courses = await db.courses.where('workspaceId').equals(workspaceId).toArray();
    return courses.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  });
}

export function getCourse(db: StudyCoachDB, courseId: string): Promise<Course | undefined> {
  return guard(() => db.courses.get(courseId));
}

export function updateCourse(
  db: StudyCoachDB,
  courseId: string,
  patch: { title?: string; description?: string; courseCode?: string; instructor?: string; selfConfidence?: number | null },
): Promise<Course> {
  return guard(() =>
    db.transaction('rw', db.courses, async () => {
      const existing = await db.courses.get(courseId);
      if (!existing) throw new RepositoryError('NOT_FOUND', 'Course not found.');
      const merged: Record<string, unknown> = { ...existing, ...patch, updatedAt: nowIso() };
      // Empty optional strings mean "remove".
      for (const key of ['courseCode', 'instructor'] as const) if (merged[key] === '') delete merged[key];
      const updated = CourseSchema.parse(merged);
      await db.courses.put(updated);
      return updated;
    }),
  );
}

/**
 * Deletes a course and every record it owns in one transaction, so a failure
 * part-way leaves everything in place and no orphaned records are possible.
 */
export function deleteCourse(db: StudyCoachDB, courseId: string): Promise<{ deletedRecords: number }> {
  const tables = [db.courses, ...COURSE_SCOPED_TABLES.map((name) => db.table(name))];
  return guard(() =>
    db.transaction('rw', tables, async () => {
      const existing = await db.courses.get(courseId);
      if (!existing) throw new RepositoryError('NOT_FOUND', 'Course not found.');
      let deletedRecords = 0;
      for (const name of COURSE_SCOPED_TABLES) {
        deletedRecords += await db.table(name).where('courseId').equals(courseId).delete();
      }
      await db.courses.delete(courseId);
      return { deletedRecords: deletedRecords + 1 };
    }),
  );
}
