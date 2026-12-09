import { useState } from 'react';
import { importSyntheticDemo } from '../../db';
import { useWorkspace } from '../../hooks/workspace-context';

/** Explicit opt-in loader for clearly labelled synthetic demo data. Never runs automatically. */
export function LoadDemoButton() {
  const { db, workspace } = useWorkspace();
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function load() {
    setBusy(true);
    try {
      const result = await importSyntheticDemo(db, workspace.id);
      setMessage(
        result.alreadyLoaded
          ? 'The synthetic demo course is already loaded.'
          : result.profileCreated
            ? 'Loaded a synthetic profile and a synthetic economics course.'
            : 'Loaded the synthetic economics course. Your existing profile was left unchanged.',
      );
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Loading the demo failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2">
      <button type="button" className="btn-secondary" onClick={() => void load()} disabled={busy}>
        {busy ? 'Loading…' : 'Load synthetic demo data'}
      </button>
      <p className="muted" role="status">
        {message ?? 'Adds an invented student profile and a small economics course, labelled as synthetic. Delete it like any course.'}
      </p>
    </div>
  );
}
