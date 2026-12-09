import { useState } from 'react';
import { CourseForm } from '../../features/courses/CourseForm';
import { ExamSetupForm } from '../../features/courses/ExamSetupForm';
import { updateCourse } from '../../db';
import { useWorkspace } from '../../hooks/workspace-context';
import { useCourse } from './CourseLayout';

export function CourseExam() {
  const { course, exam, availability } = useCourse();
  const { db } = useWorkspace();
  const [confidence, setConfidence] = useState(course.selfConfidence ? String(course.selfConfidence) : '');
  return (
    <div className="space-y-6">
      <section className="card max-w-3xl space-y-3" aria-labelledby="exam-heading">
        <h2 id="exam-heading" className="font-semibold">
          Exam and study time
        </h2>
        <p className="muted">Stored for the study planner (a later phase). No schedule or grade prediction is produced yet.</p>
        <ExamSetupForm key={exam?.id ?? 'new'} courseId={course.id} {...(exam ? { exam } : {})} availability={availability} />
      </section>
      <section className="card max-w-3xl space-y-3" aria-labelledby="details-heading">
        <h2 id="details-heading" className="font-semibold">
          Course details
        </h2>
        <CourseForm initial={{ title: course.title, description: course.description }} submitLabel="Save details" onSubmit={async (values) => void (await updateCourse(db, course.id, values))} />
        <label className="field-label" htmlFor="confidence">
          Current confidence
        </label>
        <select
          id="confidence"
          className="field-input max-w-xs"
          value={confidence}
          onChange={async (e) => {
            setConfidence(e.target.value);
            await updateCourse(db, course.id, { selfConfidence: e.target.value ? Number(e.target.value) : null });
          }}
        >
          <option value="">Prefer not to say</option>
          {[1, 2, 3, 4, 5].map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
      </section>
    </div>
  );
}
