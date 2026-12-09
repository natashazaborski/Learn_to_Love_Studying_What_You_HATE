import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import type { Workspace } from '@study-coach/core';
import {
  DatabaseOpenError,
  RepositoryError,
  StudyCoachDB,
  initializeWorkspace,
  openDatabase,
  resetWorkspace,
  RESET_CONFIRMATION,
  updateSettings,
} from '../db';
import { nowIso } from '../lib/crypto';
import { requestPersistentStorage } from '../lib/storage';

interface ReadyState {
  status: 'ready';
  db: StudyCoachDB;
  workspace: Workspace;
  /** True for the session in which the workspace was first created. */
  isNewWorkspace: boolean;
}

type WorkspaceState =
  | { status: 'loading' }
  | ReadyState
  | { status: 'error'; title: string; message: string; recoverable: boolean };

interface WorkspaceContextValue extends ReadyState {
  reset(): Promise<void>;
  acknowledgeNewWorkspace(): void;
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

export function useWorkspace(): WorkspaceContextValue {
  const value = useContext(WorkspaceContext);
  if (!value) throw new Error('useWorkspace must be used inside a ready WorkspaceProvider');
  return value;
}

/**
 * Opens IndexedDB and loads (or creates) the local workspace before rendering
 * the app. On failure it shows an explanation and never resets or recreates
 * existing data automatically.
 */
export function WorkspaceProvider({ children, databaseName }: { children: ReactNode; databaseName?: string }) {
  const [state, setState] = useState<WorkspaceState>({ status: 'loading' });
  const dbRef = useRef<StudyCoachDB | null>(null);

  const boot = useCallback(async () => {
    try {
      dbRef.current ??= new StudyCoachDB(databaseName);
      const db = await openDatabase(dbRef.current);
      const { workspace, created } = await initializeWorkspace(db);
      if (created) {
        // Best-effort; the browser decides. The result is shown in Settings.
        const granted = await requestPersistentStorage();
        await updateSettings(db, workspace.id, {
          persistentStorageRequestedAt: granted === null ? null : nowIso(),
          persistentStorageGranted: granted,
        }).catch(() => undefined);
      }
      setState({ status: 'ready', db, workspace, isNewWorkspace: created });
    } catch (error) {
      setState(describeBootError(error));
    }
  }, [databaseName]);

  useEffect(() => {
    void boot();
  }, [boot]);

  if (state.status === 'loading') {
    return (
      <div className="flex min-h-screen items-center justify-center" role="status">
        <p className="text-stone-600 dark:text-stone-300">Opening your local workspace…</p>
      </div>
    );
  }

  if (state.status === 'error') {
    return (
      <main className="mx-auto flex min-h-screen max-w-xl flex-col justify-center gap-4 p-6">
        <h1 className="text-2xl font-semibold">{state.title}</h1>
        <p className="text-stone-700 dark:text-stone-300">{state.message}</p>
        <p className="text-sm text-stone-600 dark:text-stone-400">
          Your existing data has not been deleted or replaced. Nothing was reset automatically.
        </p>
        {state.recoverable && (
          <button
            type="button"
            className="btn-primary self-start"
            onClick={() => {
              setState({ status: 'loading' });
              void boot();
            }}
          >
            Try again
          </button>
        )}
      </main>
    );
  }

  const value: WorkspaceContextValue = {
    ...state,
    async reset() {
      const { workspace } = await resetWorkspace(state.db, RESET_CONFIRMATION);
      setState({ status: 'ready', db: state.db, workspace, isNewWorkspace: true });
    },
    acknowledgeNewWorkspace() {
      setState((current) => (current.status === 'ready' ? { ...current, isNewWorkspace: false } : current));
    },
  };

  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

function describeBootError(error: unknown): WorkspaceState {
  if (error instanceof DatabaseOpenError) {
    const titles: Record<DatabaseOpenError['kind'], string> = {
      unavailable: 'Local storage is unavailable',
      newer_version: 'Your data needs a newer version of the app',
      migration_failed: 'Your data could not be upgraded',
      quota_exceeded: 'The browser is out of storage space',
      blocked: 'Another tab is blocking the update',
      unknown: 'Local storage could not be opened',
    };
    return { status: 'error', title: titles[error.kind], message: error.message, recoverable: error.kind !== 'newer_version' };
  }
  if (error instanceof RepositoryError) {
    return { status: 'error', title: 'Your workspace could not be loaded', message: error.message, recoverable: true };
  }
  const message = error instanceof Error ? error.message : 'An unexpected error occurred.';
  return { status: 'error', title: 'Your workspace could not be loaded', message, recoverable: true };
}
