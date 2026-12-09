import { ExamSchema, type Exam } from '@study-coach/core';
import { newId, nowIso } from '../../lib/crypto';
import type { StudyCoachDB } from '../database';
import { RepositoryError, guard } from '../errors';

export interface ExamInput {
  courseId: string;
  title: string;
  scheduledAt: string;
  timeZone: string;
  durationMinutes?: number;
  scopeNotes?: string;
  targetGrade?: string;
}

export function createExam(db: StudyCoachDB, input: ExamInput): Promise<Exam> {
  return guard(() =>
    db.transaction('rw', db.courses, db.exams, async () => {
      const course = await db.courses.get(input.courseId);
      if (!course) throw new RepositoryError('NOT_FOUND', 'Course not found.');
      const at = nowIso();
      const exam = ExamSchema.parse({
        ...input,
        id: newId(),
        workspaceId: course.workspaceId,
        scopeNotes: input.scopeNotes ?? '',
        status: 'upcoming',
        createdAt: at,
        updatedAt: at,
      });
      await db.exams.add(exam);
      return exam;
    }),
  );
}

export function listExams(db: StudyCoachDB, courseId: string): Promise<Exam[]> {
  return guard(() => db.exams.where('courseId').equals(courseId).sortBy('scheduledAt'));
}

export function updateExam(
  db: StudyCoachDB,
  examId: string,
  patch: Partial<Omit<Exam, 'id' | 'workspaceId' | 'courseId' | 'createdAt' | 'updatedAt'>>,
): Promise<Exam> {
  return guard(() =>
    db.transaction('rw', db.exams, async () => {
      const existing = await db.exams.get(examId);
      if (!existing) throw new RepositoryError('NOT_FOUND', 'Exam not found.');
      const updated = ExamSchema.parse({ ...existing, ...patch, updatedAt: nowIso() });
      await db.exams.put(updated);
      return updated;
    }),
  );
}

/** Deletes an exam together with its availability windows, plans and plan blocks. */
export function deleteExam(db: StudyCoachDB, examId: string): Promise<void> {
  return guard(() =>
    db.transaction('rw', [db.exams, db.availabilityWindows, db.studyPlans, db.studyBlocks], async () => {
      const existing = await db.exams.get(examId);
      if (!existing) throw new RepositoryError('NOT_FOUND', 'Exam not found.');
      const planIds = await db.studyPlans.where('examId').equals(examId).primaryKeys();
      if (planIds.length > 0) await db.studyBlocks.where('planId').anyOf(planIds).delete();
      await db.studyPlans.where('examId').equals(examId).delete();
      await db.availabilityWindows.where('examId').equals(examId).delete();
      await db.exams.delete(examId);
    }),
  );
}
