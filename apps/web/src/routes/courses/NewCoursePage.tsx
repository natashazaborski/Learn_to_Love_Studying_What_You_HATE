import { useLiveQuery } from 'dexie-react-hooks';
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { LIMITS } from '@study-coach/core';
import { Notice } from '../../components/ui';
import { createCourse } from '../../db';
import { ExamSetupForm } from '../../features/courses/ExamSetupForm';
import { UploadZone } from '../../features/courses/UploadZone';
import { AiConsentGate } from '../../features/AiConsentGate';
import { useWorkspace } from '../../hooks/workspace-context';
import { newId } from '../../lib/crypto';

const STEPS = ['Course details', 'Exam and study time', 'Course materials'] as const;

/** Guided setup: one step at a time, every step after the first can be skipped. */
export function NewCoursePage() {
  const { db, workspace } = useWorkspace();
  const [step, setStep] = useState(0);
  const [courseId, setCourseId] = useState<string | null>(null);
  const [form, setForm] = useState({ title: '', courseCode: '', description: '', instructor: '', selfConfidence: '' });
  const [error, setError] = useState<string | null>(null);
  const availability = useLiveQuery(async () => {
    if (!courseId) return { exam: undefined, windows: [] };
    const exam = (await db.exams.where('courseId').equals(courseId).toArray())[0];
    return { exam, windows: exam ? await db.availabilityWindows.where('examId').equals(exam.id).toArray() : [] };
  }, [db, courseId]);

  async function createDetails(event: FormEvent) {
    event.preventDefault();
    if (!form.title.trim()) {
      setError('Enter a course title.');
      return;
    }
    try {
      const course = await createCourse(db, workspace.id, {
        id: newId(),
        title: form.title.trim(),
        description: form.description.trim(),
        courseCode: form.courseCode,
        instructor: form.instructor,
        selfConfidence: form.selfConfidence ? Number(form.selfConfidence) : null,
      });
      setCourseId(course.id);
      setStep(1);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Saving failed.');
    }
  }

  return (
    <div className="space-y-6">
      <h1 className="text-3xl font-semibold tracking-tight">Set up a course</h1>
      <ol className="flex flex-wrap gap-2 text-sm" aria-label="Setup steps">
        {STEPS.map((label, i) => (
          <li key={label} className={`rounded-full px-3 py-1 ${i === step ? 'bg-teal-700 text-white' : 'bg-stone-200 dark:bg-stone-800'}`} aria-current={i === step ? 'step' : undefined}>
            {i + 1}. {label}
          </li>
        ))}
      </ol>

      {step === 0 && (
        <form className="card max-w-2xl space-y-4" onSubmit={(e) => void createDetails(e)} noValidate>
          <div>
            <label htmlFor="c-title" className="field-label">
              Course title
            </label>
            <input id="c-title" className="field-input" maxLength={LIMITS.courseTitleMax} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="c-code" className="field-label">
                Course code <span className="muted font-normal">(optional)</span>
              </label>
              <input id="c-code" className="field-input" maxLength={40} value={form.courseCode} onChange={(e) => setForm({ ...form, courseCode: e.target.value })} />
            </div>
            <div>
              <label htmlFor="c-instructor" className="field-label">
                Instructor <span className="muted font-normal">(optional)</span>
              </label>
              <input id="c-instructor" className="field-input" value={form.instructor} onChange={(e) => setForm({ ...form, instructor: e.target.value })} />
            </div>
          </div>
          <div>
            <label htmlFor="c-desc" className="field-label">
              Description <span className="muted font-normal">(optional)</span>
            </label>
            <textarea id="c-desc" className="field-input min-h-20" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          </div>
          <div>
            <label htmlFor="c-conf" className="field-label">
              How confident do you feel about this course right now? <span className="muted font-normal">(optional)</span>
            </label>
            <select id="c-conf" className="field-input" value={form.selfConfidence} onChange={(e) => setForm({ ...form, selfConfidence: e.target.value })}>
              <option value="">Prefer not to say</option>
              <option value="1">1 · Lost</option>
              <option value="2">2 · Shaky</option>
              <option value="3">3 · Okay</option>
              <option value="4">4 · Fairly confident</option>
              <option value="5">5 · Very confident</option>
            </select>
            <p className="muted mt-1 text-xs">Used only to order what to review first. It is never turned into a predicted grade.</p>
          </div>
          {error && (
            <Notice tone="bad" role="alert">
              {error}
            </Notice>
          )}
          <button type="submit" className="btn-primary">
            Continue
          </button>
        </form>
      )}

      {step === 1 && courseId && availability && (
        <div className="card max-w-3xl space-y-4">
          <ExamSetupForm courseId={courseId} {...(availability.exam ? { exam: availability.exam } : {})} availability={availability.windows} onSaved={() => setStep(2)} />
          <button type="button" className="btn-secondary" onClick={() => setStep(2)}>
            Skip for now
          </button>
        </div>
      )}

      {step === 2 && courseId && (
        <div className="card max-w-3xl space-y-4">
          <AiConsentGate />
          <UploadZone courseId={courseId} />
          <p className="muted">
            Processing runs while this app is open. If you close it, processing pauses and resumes from where it stopped when you come back.
          </p>
          <Link to={`/courses/${courseId}`} className="btn-primary">
            Go to course
          </Link>
        </div>
      )}
    </div>
  );
}
