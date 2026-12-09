import { useLiveQuery } from 'dexie-react-hooks';
import { Link } from 'react-router';
import { ProviderBadge } from '../components/ProviderBadge';
import { useGatewayHealth } from '../hooks/use-gateway-health';
import { useWorkspace } from '../hooks/workspace-context';

export function HomePage() {
  const { db, workspace } = useWorkspace();
  const { state: gateway } = useGatewayHealth();
  const profile = useLiveQuery(() => db.profiles.where('workspaceId').equals(workspace.id).first(), [db, workspace.id]);
  const courseCount = useLiveQuery(() => db.courses.where('workspaceId').equals(workspace.id).count(), [db, workspace.id]);

  const loading = profile === undefined && courseCount === undefined;
  const hasProfile = Boolean(profile);
  const hasCourses = (courseCount ?? 0) > 0;
  const isEmpty = !loading && !hasProfile && !hasCourses;

  return (
    <div className="space-y-8">
      <section>
        <h1 className="text-3xl font-semibold tracking-tight">Welcome</h1>
        <p className="mt-2 max-w-2xl text-stone-700 dark:text-stone-300">
          This coach will take responsibility for what you study next: it will explain, ask, check your answers and plan your reviews.
          You won't have to prompt it. Right now it is an early foundation, so most learning features are still on the way.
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
          </div>
          <div className="card">
            <dt className="muted">Courses</dt>
            <dd className="mt-1 font-medium" data-testid="course-status">
              {courseCount === undefined ? 'Loading…' : courseCount === 0 ? 'No courses yet' : `${courseCount} saved`}
            </dd>
            <dd className="mt-2">
              <Link to="/courses" className="text-sm text-teal-800 underline dark:text-teal-300">
                {hasCourses ? 'View courses' : 'Create a course'}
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

      {!isEmpty && !loading && (
        <section className="card" aria-labelledby="next-heading">
          <h2 id="next-heading" className="font-semibold">
            Your next learning action
          </h2>
          <p className="muted mt-1">
            The proactive study session is not built yet. Once course materials can be imported (next phase), the coach will choose
            your next activity here.
          </p>
        </section>
      )}
    </div>
  );
}
