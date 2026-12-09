import { useLiveQuery } from 'dexie-react-hooks';
import { Link } from 'react-router';
import { ProviderBadge } from '../components/ProviderBadge';
import { useGatewayHealth } from '../hooks/use-gateway-health';
import { useWorkspace } from '../hooks/workspace-context';
import { formatCountdown } from '../lib/time';

export function HomePage() {
  const { db, workspace } = useWorkspace();
  const { state: gateway } = useGatewayHealth();
  const profile = useLiveQuery(() => db.profiles.where('workspaceId').equals(workspace.id).first(), [db, workspace.id]);
  const courses = useLiveQuery(
    async () => {
      const list = await db.courses.where('workspaceId').equals(workspace.id).toArray();
      return Promise.all(
        list.map(async (course) => {
          const exams = await db.exams.where('courseId').equals(course.id).sortBy('scheduledAt');
          const exam = exams.find((e) => e.status === 'upcoming') ?? exams[0];
          const [documents, concepts, activeJobs] = await Promise.all([
            db.documents.where('courseId').equals(course.id).count(),
            db.concepts.where('courseId').equals(course.id).filter((c) => c.reviewStatus !== 'rejected').count(),
            db.localJobs.where('courseId').equals(course.id).filter((j) => j.status === 'queued' || j.status === 'running' || j.status === 'waiting').count(),
          ]);
          return { course, exam, documents, concepts, activeJobs };
        }),
      );
    },
    [db, workspace.id],
  );

  const loading = profile === undefined && courses === undefined;
  const hasProfile = Boolean(profile);
  const courseCount = courses?.length;
  const isEmpty = !loading && !hasProfile && courseCount === 0;

  return (
    <div className="space-y-8">
      <section>
        <h1 className="text-3xl font-semibold tracking-tight">Welcome</h1>
        <p className="mt-2 max-w-2xl text-stone-700 dark:text-stone-300">
          This coach will take responsibility for what you study next: it will explain, ask, check your answers and plan your reviews. You won't have to prompt it. It
          can now organise your course materials into concepts; the study sessions themselves arrive in the next phase.
        </p>
      </section>

      {isEmpty && (
        <section className="card border-teal-200 bg-teal-50 dark:border-teal-900 dark:bg-teal-950/40" aria-labelledby="get-started">
          <h2 id="get-started" className="text-lg font-semibold">
            Let's get you set up
          </h2>
          <p className="mt-1 text-sm text-stone-700 dark:text-stone-300">
            You have no learning profile or courses yet. Onboarding takes a couple of minutes and everything stays on this device.
          </p>
          <Link to="/onboarding" className="btn-primary mt-4">
            Start onboarding
          </Link>
        </section>
      )}

      <section aria-labelledby="status-heading">
        <h2 id="status-heading" className="sr-only">
          Status
        </h2>
        <dl className="grid gap-4 sm:grid-cols-3">
          <div className="card">
            <dt className="muted">Learning profile</dt>
            <dd className="mt-1 font-medium" data-testid="profile-status">
              {loading ? 'Loading…' : hasProfile ? `Saved (${profile?.interests.length ?? 0} interests)` : 'Not created yet'}
            </dd>
            <dd className="mt-2">
              <Link to="/profile" className="text-sm text-teal-800 underline dark:text-teal-300">
                {hasProfile ? 'View profile' : 'Create a profile'}
              </Link>
            </dd>
          </div>
          <div className="card">
            <dt className="muted">Courses</dt>
            <dd className="mt-1 font-medium" data-testid="course-status">
              {courseCount === undefined ? 'Loading…' : courseCount === 0 ? 'No courses yet' : `${courseCount} saved`}
            </dd>
            <dd className="mt-2">
              <Link to="/courses" className="text-sm text-teal-800 underline dark:text-teal-300">
                {courseCount ? 'View courses' : 'Create a course'}
              </Link>
            </dd>
          </div>
          <div className="card">
            <dt className="muted">AI provider</dt>
            <dd className="mt-1">
              <ProviderBadge state={gateway} />
            </dd>
          </div>
        </dl>
      </section>

      {courses && courses.length > 0 && (
        <section className="space-y-3" aria-labelledby="next-heading">
          <h2 id="next-heading" className="font-semibold">
            Your courses
          </h2>
          <ul className="grid gap-4 sm:grid-cols-2">
            {courses.map(({ course, exam, documents, concepts, activeJobs }) => (
              <li key={course.id} className="card space-y-1">
                <Link to={`/courses/${course.id}`} className="font-medium underline">
                  {course.title}
                </Link>
                <p className="muted text-sm">{exam ? `Exam in ${formatCountdown(exam.scheduledAt)}` : 'No exam date yet'}</p>
                <p className="text-sm">
                  {documents === 0
                    ? 'Next: upload your course materials.'
                    : activeJobs > 0
                      ? `Processing ${activeJobs} item(s)…`
                      : `${concepts} concepts ready to review.`}
                </p>
              </li>
            ))}
          </ul>
          <p className="muted text-sm">Guided study sessions start in the next phase. Until then, review the concepts the coach extracted.</p>
        </section>
      )}
    </div>
  );
}
