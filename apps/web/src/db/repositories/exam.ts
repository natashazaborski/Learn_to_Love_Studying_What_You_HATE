import { AvailabilityWindowSchema, ExamSchema, type AvailabilityWindow, type Exam, type ExamFormat } from '@study-coach/core';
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
  formats?: ExamFormat[];
  weightPercent?: number;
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
        formats: input.formats ?? [],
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

/** The next upcoming exam for a course, if any. */
export async function getPrimaryExam(db: StudyCoachDB, courseId: string): Promise<Exam | undefined> {
  const exams = await listExams(db, courseId);
  return exams.find((e) => e.status === 'upcoming') ?? exams[0];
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
      const merged: Record<string, unknown> = { ...existing, ...patch, updatedAt: nowIso() };
      for (const key of ['targetGrade', 'durationMinutes', 'weightPercent'] as const) {
        if (merged[key] === undefined || merged[key] === '') delete merged[key];
      }
      const updated = ExamSchema.parse(merged);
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

// ------------------------------------------------------- availability

export type AvailabilityInput =
  | { kind: 'recurring'; dayOfWeek: number; startTime: string; endTime: string; intensity?: AvailabilityWindow['intensity'] }
  | { kind: 'one_off'; startsAt: string; endsAt: string; intensity?: AvailabilityWindow['intensity'] };

/** Replaces all availability windows for an exam atomically (the form edits them as a set). */
export function replaceAvailability(db: StudyCoachDB, examId: string, windows: AvailabilityInput[]): Promise<AvailabilityWindow[]> {
  return guard(() =>
    db.transaction('rw', db.exams, db.availabilityWindows, async () => {
      const exam = await db.exams.get(examId);
      if (!exam) throw new RepositoryError('NOT_FOUND', 'Exam not found.');
      const at = nowIso();
      const records = windows.map((w) =>
        AvailabilityWindowSchema.parse({ ...w, intensity: w.intensity ?? 'focused', id: newId(), courseId: exam.courseId, examId, createdAt: at, updatedAt: at }),
      );
      await db.availabilityWindows.where('examId').equals(examId).delete();
      await db.availabilityWindows.bulkAdd(records);
      return records;
    }),
  );
}

export function listAvailability(db: StudyCoachDB, examId: string): Promise<AvailabilityWindow[]> {
  return guard(() => db.availabilityWindows.where('examId').equals(examId).toArray());
}

/** Weekly study minutes from recurring windows (one-off windows are excluded). */
export function weeklyStudyMinutes(windows: readonly AvailabilityWindow[]): number {
  return windows.reduce((sum, w) => {
    if (w.kind !== 'recurring') return sum;
    const [sh, sm] = w.startTime.split(':').map(Number);
    const [eh, em] = w.endTime.split(':').map(Number);
    return sum + (eh! * 60 + em!) - (sh! * 60 + sm!);
  }, 0);
}
