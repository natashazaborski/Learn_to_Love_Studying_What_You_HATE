import { useLiveQuery } from 'dexie-react-hooks';
import { releaseConsentWaits, updateSettings } from '../db';
import { useGatewayHealth } from '../hooks/use-gateway-health';
import { useServices } from '../hooks/services-context';
import { useWorkspace } from '../hooks/workspace-context';
import { nowIso } from '../lib/crypto';

/**
 * Shown when a live provider is configured and the student has not yet
 * approved cloud processing. Nothing is sent to the provider until they do.
 */
export function AiConsentGate() {
  const { db, workspace } = useWorkspace();
  const { runner } = useServices();
  const { state } = useGatewayHealth();
  const settings = useLiveQuery(() => db.settings.get(workspace.id), [db, workspace.id]);
  if (state.status !== 'online' || state.health.mockMode || !settings || settings.cloudProcessingAcknowledgedAt) return null;

  async function allow() {
    await updateSettings(db, workspace.id, { cloudProcessingAcknowledgedAt: nowIso() });
    await releaseConsentWaits(db);
    runner.wake();
  }

  return (
    <section className="rounded-md border border-amber-300 bg-amber-50 p-4 dark:border-amber-800 dark:bg-amber-950/40" aria-labelledby="consent-heading" data-testid="consent-gate">
      <h2 id="consent-heading" className="font-semibold">
        Allow AI processing with Groq?
      </h2>
      <p className="mt-1 text-sm">
        To organize your course, short excerpts of your uploaded materials (a few paragraphs per request) will be sent through your local gateway to Groq. When you ask
        for a personalized explanation, the relevant concept, its source excerpts and up to three approved interests are sent. Original files, your full profile and
        your study history are never sent. Processing follows Groq's terms; it is not private on-device processing.
      </p>
      <div className="mt-3 flex gap-2">
        <button type="button" className="btn-primary" onClick={() => void allow()}>
          Allow AI processing
        </button>
      </div>
      <p className="muted mt-2 text-xs">You can withdraw this in Settings at any time. Mock mode never sends anything.</p>
    </section>
  );
}
