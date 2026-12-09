import { useLiveQuery } from 'dexie-react-hooks';
import { Link } from 'react-router';
import { LoadDemoButton } from '../features/demo/LoadDemoButton';
import { InterestsForm } from '../features/onboarding/InterestsForm';
import { useWorkspace } from '../hooks/workspace-context';

export function OnboardingPage() {
  const { db, workspace } = useWorkspace();
  const profile = useLiveQuery(() => db.profiles.where('workspaceId').equals(workspace.id).first(), [db, workspace.id], null);

  return (
    <div className="space-y-8">
      <section>
        <h1 className="text-3xl font-semibold tracking-tight">Welcome to your study coach</h1>
        <p className="mt-3 max-w-2xl text-stone-700 dark:text-stone-300">
          You've studied by prompting an AI. This coach works the other way round: it decides what to learn next, explains it through
          things you already care about, then checks that you can recall it without help.
        </p>
        <p className="muted mt-3 max-w-2xl">
          A local workspace has been created in this browser. Your work is saved on this device only, with no account or cloud
          database. See Settings for exactly what that means.
        </p>
      </section>

      <ol className="space-y-4">
        <li className="card">
          <h2 className="font-semibold">1. Tell the coach what you enjoy</h2>
          <div className="mt-3">{profile !== null && <InterestsForm profile={profile} />}</div>
        </li>
        <li className="card">
          <h2 className="font-semibold">2. Add a course</h2>
          <p className="muted mt-1">Create the course you need to study for.</p>
          <Link to="/courses" className="btn-primary mt-3">
            Create a course
          </Link>
        </li>
        <li className="card">
          <h2 className="font-semibold">
            3. Upload course materials <span className="muted font-normal">(upcoming)</span>
          </h2>
          <p className="muted mt-1">Lecture slides, notes and exam outlines will be imported and organised into concepts in the next phase.</p>
        </li>
        <li className="card">
          <h2 className="font-semibold">
            4. Set your exam date and availability <span className="muted font-normal">(upcoming)</span>
          </h2>
          <p className="muted mt-1">The coach will build and adjust a study plan around your deadline.</p>
        </li>
      </ol>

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
