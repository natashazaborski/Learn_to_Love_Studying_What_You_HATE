import { useLiveQuery } from 'dexie-react-hooks';
import { useState, type ReactNode } from 'react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { ProviderBadge } from '../components/ProviderBadge';
import { updateSettings } from '../db';
import { LoadDemoButton } from '../features/demo/LoadDemoButton';
import { AiUsagePanel } from '../features/settings/AiUsagePanel';
import { DiagnosticsPanel } from '../features/settings/DiagnosticsPanel';
import { useGatewayHealth } from '../hooks/use-gateway-health';
import { useStorageStatus } from '../hooks/use-storage-status';
import { useWorkspace } from '../hooks/workspace-context';
import { nowIso } from '../lib/crypto';
import { formatBytes, requestPersistentStorage } from '../lib/storage';

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section className="card space-y-3" aria-labelledby={id}>
      <h2 id={id} className="text-lg font-semibold">
        {title}
      </h2>
      {children}
    </section>
  );
}

export function SettingsPage() {
  const { db, workspace, reset } = useWorkspace();
  const { state: gateway, refresh: refreshGateway } = useGatewayHealth();
  const { status: storage, refresh: refreshStorage } = useStorageStatus();
  const settings = useLiveQuery(() => db.settings.get(workspace.id), [db, workspace.id]);
  const [confirmReset, setConfirmReset] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  async function requestPersistence() {
    const granted = await requestPersistentStorage();
    if (granted !== null) {
      await updateSettings(db, workspace.id, { persistentStorageRequestedAt: nowIso(), persistentStorageGranted: granted });
    }
    refreshStorage();
  }

  async function doReset() {
    setResetting(true);
    try {
      await reset();
      setConfirmReset(false);
      setNotice('All local data was erased and a new empty workspace was created.');
      refreshStorage();
    } catch (error) {
      setNotice(error instanceof Error ? `Reset failed: ${error.message}` : 'Reset failed.');
    } finally {
      setResetting(false);
    }
  }

  const persistenceText =
    storage === null
      ? 'Checking…'
      : !storage.persistenceSupported
        ? 'Not supported by this browser'
        : storage.persisted
          ? 'Granted: the browser will not evict this data automatically'
          : 'Not granted: the browser may evict this data under storage pressure';

  return (
    <div className="space-y-6">
      <h1 className="text-3xl font-semibold tracking-tight">Settings</h1>
      {notice && (
        <p role="status" className="rounded-md bg-stone-200 p-3 text-sm dark:bg-stone-800">
          {notice}
        </p>
      )}

      <Section id="workspace-heading" title="Local workspace">
        <dl className="grid gap-2 text-sm sm:grid-cols-[12rem_1fr]">
          <dt className="muted">Workspace identifier</dt>
          <dd>
            <code className="break-all rounded bg-stone-100 px-1.5 py-0.5 dark:bg-stone-800" data-testid="workspace-id">
              {workspace.id}
            </code>
          </dd>
          <dt className="muted">Created</dt>
          <dd>{new Date(workspace.createdAt).toLocaleString()}</dd>
        </dl>
        <p className="muted">
          This random identifier labels your local records. It is not an account, it does not identify you, and it cannot be used to
          retrieve your data from another device.
        </p>
      </Section>

      <Section id="storage-heading" title="Storage on this device">
        <dl className="grid gap-2 text-sm sm:grid-cols-[12rem_1fr]" data-testid="storage-info">
          <dt className="muted">Estimated usage</dt>
          <dd data-testid="storage-usage">
            {storage === null
              ? 'Checking…'
              : storage.estimateSupported
                ? `${formatBytes(storage.usageBytes)} of ${formatBytes(storage.quotaBytes)} available to this site`
                : 'Not reported by this browser'}
          </dd>
          <dt className="muted">Persistent storage</dt>
          <dd data-testid="storage-persistence">{persistenceText}</dd>
        </dl>
        {storage?.persistenceSupported && !storage.persisted && (
          <button type="button" className="btn-secondary" onClick={() => void requestPersistence()}>
            Request persistent storage
          </button>
        )}
        {settings?.persistentStorageRequestedAt && settings.persistentStorageGranted === false && (
          <p className="muted">The browser declined the last request. Some browsers grant it after you bookmark or install the site.</p>
        )}
      </Section>

      <Section id="ai-heading" title="AI gateway and provider">
        <dl className="grid gap-2 text-sm sm:grid-cols-[12rem_1fr]" data-testid="gateway-info">
          <dt className="muted">Gateway</dt>
          <dd data-testid="gateway-status">
            {gateway.status === 'checking'
              ? 'Checking…'
              : gateway.status === 'online'
                ? `Connected (version ${gateway.health.version})`
                : 'Not reachable'}
          </dd>
          <dt className="muted">Active provider</dt>
          <dd>
            <ProviderBadge state={gateway} />
          </dd>
          <dt className="muted">Provider configuration</dt>
          <dd data-testid="provider-configuration">
            {gateway.status !== 'online'
              ? 'Unknown while the gateway is unreachable'
              : gateway.health.configured
                ? 'Available'
                : 'Missing'}
          </dd>
          {gateway.status === 'online' && !gateway.health.mockMode && (
            <>
              <dt className="muted">Models</dt>
              <dd>
                {gateway.health.models.text} (reasoning), {gateway.health.models.fast} (routine)
              </dd>
            </>
          )}
        </dl>
        {gateway.status === 'online' && gateway.health.configurationIssues.length > 0 && (
          <ul className="list-disc pl-5 text-sm text-red-800 dark:text-red-300">
            {gateway.health.configurationIssues.map((issue) => (
              <li key={issue}>{issue}</li>
            ))}
          </ul>
        )}
        {gateway.status === 'offline' && (
          <p className="text-sm text-amber-800 dark:text-amber-300">
            The local gateway is not running or not reachable. Start it with <code>pnpm dev</code>. Your saved data is unaffected.
          </p>
        )}
        <button type="button" className="btn-secondary" onClick={refreshGateway}>
          Check again
        </button>
        <hr className="border-stone-200 dark:border-stone-800" />
        <h3 className="font-medium">AI connection test</h3>
        <DiagnosticsPanel gateway={gateway} />
      </Section>

      <Section id="ai-usage-heading" title="AI processing and usage">
        <AiUsagePanel gateway={gateway} />
      </Section>

      <Section id="privacy-heading" title="Where your data lives">
        <div className="space-y-2 text-sm text-stone-700 dark:text-stone-300">
          <p>
            Your profile, courses and progress are stored in this browser's IndexedDB on this device. There is no account and no cloud
            database. Nothing is synced between devices or browsers.
          </p>
          <p>
            <strong>Local-first does not mean offline or private inference.</strong> With a live provider, short excerpts of your course
            material (and, for personalized explanations, up to three approved interests) are sent through the local gateway to the
            configured AI provider, under that provider's terms, after you allow it. Original files stay here. Mock mode sends nothing anywhere.
          </p>
          <p>
            Browser storage can be lost: clearing site data, private browsing windows, or the browser evicting data under storage
            pressure will remove it. IndexedDB is not encrypted by this app. Anyone with access to this browser profile can read it.
            Backup and export are planned for a later phase.
          </p>
          <p>API keys are kept only in the gateway's server environment. They are never stored in the browser.</p>
        </div>
      </Section>

      <Section id="demo-heading" title="Demo data">
        <LoadDemoButton />
      </Section>

      <Section id="reset-heading" title="Reset local data">
        <p className="text-sm text-stone-700 dark:text-stone-300">
          Permanently erases every profile, course and record stored by this app in this browser, then starts a new empty workspace.
          This cannot be undone.
        </p>
        <button type="button" className="btn-danger" onClick={() => setConfirmReset(true)}>
          Reset all local data…
        </button>
      </Section>

      <ConfirmDialog
        open={confirmReset}
        title="Erase all local data?"
        confirmLabel="Erase everything"
        requireText="RESET"
        busy={resetting}
        onCancel={() => setConfirmReset(false)}
        onConfirm={() => void doReset()}
      >
        <p>This deletes your learning profile, all courses and all study records from this browser. There is no backup and no undo.</p>
      </ConfirmDialog>
    </div>
  );
}
