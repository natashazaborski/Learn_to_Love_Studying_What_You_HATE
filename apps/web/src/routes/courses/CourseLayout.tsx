import { Outlet, useOutletContext, useParams } from 'react-router';
import { Tabs } from '../../components/ui';
import { useCourseData, type CourseData } from '../../hooks/use-course-data';
import { formatCountdown } from '../../lib/time';

export function useCourse(): CourseData {
  return useOutletContext<CourseData>();
}

export function CourseLayout() {
  const { courseId = '' } = useParams();
  const data = useCourseData(courseId);
  if (data === undefined) return <p className="muted">Loading course…</p>;
  if (data === null) return <p>That course does not exist on this device.</p>;
  const { course, exam } = data;
  const base = `/courses/${course.id}`;
  return (
    <div className="space-y-6">
      <header>
        <p className="muted">{course.courseCode ?? 'Course'}</p>
        <h1 className="text-3xl font-semibold tracking-tight" data-testid="course-heading">
          {course.title}
        </h1>
        {exam && (
          <p className="mt-1 text-sm" data-testid="exam-countdown">
            {exam.title}: <strong>{formatCountdown(exam.scheduledAt)}</strong> remaining
          </p>
        )}
      </header>
      <Tabs
        items={[
          { to: base, label: 'Overview', end: true },
          { to: `${base}/documents`, label: 'Documents' },
          { to: `${base}/concepts`, label: 'Concepts' },
          { to: `${base}/graph`, label: 'Knowledge graph' },
          { to: `${base}/coverage`, label: 'Coverage' },
          { to: `${base}/exam`, label: 'Exam & time' },
        ]}
      />
      <Outlet context={data} />
    </div>
  );
}
