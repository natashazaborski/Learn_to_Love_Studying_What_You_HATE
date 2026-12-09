import { useLiveQuery } from 'dexie-react-hooks';
import { Link } from 'react-router';
import { LoadDemoButton } from '../features/demo/LoadDemoButton';
import { useWorkspace } from '../hooks/workspace-context';

export function OnboardingPage() {
  const { db, workspace } = useWorkspace();
  const profile = useLiveQuery(() => db.profiles.where('workspaceId').equals(workspace.id).first(), [db, workspace.id], null);
  const courseCount = useLiveQuery(() => db.courses.where('workspaceId').equals(workspace.id).count(), [db, workspace.id], 0);

  return (
    <div className="space-y-8">
      <section>
        <h1 className="text-3xl font-semibold tracking-tight">Welcome to your study coach</h1>
        <p className="mt-3 max-w-2xl text-stone-700 dark:text-stone-300">
          You've studied by prompting an AI. This coach works the other way round: it decides what to learn next, explains it through things you already care about,
          then checks that you can recall it without help.
        </p>
        <p className="muted mt-3 max-w-2xl">
          A local workspace has been created in this browser. Your work is saved on this device only, with no account or cloud database. See Settings for exactly what
          that means.
        </p>
      </section>

      <section aria-labelledby="step-profile" className="space-y-3">
        <h2 id="step-profile" className="text-xl font-semibold">
          1. Tell the coach what you care about {profile && <span className="muted text-sm font-normal">(done — version {profile.version})</span>}
        </h2>
        <div className="grid gap-4 md:grid-cols-2">
          <Link to="/profile/import" className="card block hover:border-teal-600">
            <h3 className="font-semibold">Import my context from an AI</h3>
            <p className="muted mt-1">If ChatGPT, Claude, Gemini or another assistant already knows your interests, copy our prompt into it and upload what it writes.</p>
          </Link>
          <Link to="/profile/interview" className="card block hover:border-teal-600">
            <h3 className="font-semibold">Tell the app about myself</h3>
            <p className="muted mt-1">Answer up to ten short questions, one at a time. Skip any you like.</p>
          </Link>
        </div>
      </section>

      <section aria-labelledby="step-course" className="space-y-3">
        <h2 id="step-course" className="text-xl font-semibold">
          2. Add a course and its materials {courseCount > 0 && <span className="muted text-sm font-normal">({courseCount} so far)</span>}
        </h2>
        <p className="muted">Enter your exam date and study time, then upload slides, notes and an exam outline. The coach organizes them into concepts.</p>
        <Link to="/courses/new" className="btn-primary">
          Set up a course
        </Link>
      </section>

      <section className="card" aria-labelledby="demo-heading">
        <h2 id="demo-heading" className="font-semibold">
          Just exploring?
        </h2>
        <div className="mt-3">
          <LoadDemoButton />
        </div>
      </section>
    </div>
  );
}
