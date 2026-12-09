import {
  ApplicationSettingsSchema,
  DATA_SCHEMA_VERSION,
  DEFAULT_AI_BUDGET,
  WorkspaceSchema,
  type ApplicationSettings,
  type Workspace,
} from '@study-coach/core';
import { newId, nowIso } from '../../lib/crypto';
import type { StudyCoachDB } from '../database';
import { RepositoryError, guard } from '../errors';

export interface WorkspaceBootstrap {
  workspace: Workspace;
  settings: ApplicationSettings;
  /** True only when this call created a brand-new workspace. */
  created: boolean;
}

export function defaultSettings(workspaceId: string, at: string = nowIso()): ApplicationSettings {
  return ApplicationSettingsSchema.parse({
    workspaceId,
    theme: 'system',
    cloudProcessingAcknowledgedAt: null,
    persistentStorageRequestedAt: null,
    persistentStorageGranted: null,
    demoDataLoadedAt: null,
    aiBudget: { ...DEFAULT_AI_BUDGET },
    createdAt: at,
    updatedAt: at,
  });
}

/**
 * Returns the existing local workspace, or creates one on first run.
 *
 * Runs in a single read-write transaction, which IndexedDB serializes across
 * tabs, so two tabs opening simultaneously cannot create two workspaces. An
 * existing workspace is never replaced: if it fails validation this throws
 * CORRUPTED_DATA instead of overwriting it.
 */
export function initializeWorkspace(db: StudyCoachDB): Promise<WorkspaceBootstrap> {
  return guard(() =>
    db.transaction('rw', db.workspaces, db.settings, async () => {
      const existing = await db.workspaces.orderBy('createdAt').first();
      if (existing) {
        const parsed = WorkspaceSchema.safeParse(existing);
        if (!parsed.success) {
          throw new RepositoryError(
            'CORRUPTED_DATA',
            'The saved workspace record is invalid. It has been left untouched so it can be recovered.',
          );
        }
        let settings = await db.settings.get(parsed.data.id);
        if (!settings) {
          // Non-destructive repair: settings are derived defaults, never user data.
          settings = defaultSettings(parsed.data.id);
          await db.settings.add(settings);
        }
        return { workspace: parsed.data, settings, created: false };
      }

      const at = nowIso();
      const workspace = WorkspaceSchema.parse({
        id: newId(),
        schemaVersion: DATA_SCHEMA_VERSION,
        createdAt: at,
        updatedAt: at,
      });
      const settings = defaultSettings(workspace.id, at);
      await db.workspaces.add(workspace);
      await db.settings.add(settings);
      return { workspace, settings, created: true };
    }),
  );
}

export function getWorkspace(db: StudyCoachDB): Promise<Workspace | undefined> {
  return guard(() => db.workspaces.orderBy('createdAt').first());
}

export async function requireWorkspace(db: StudyCoachDB, workspaceId: string): Promise<Workspace> {
  const workspace = await db.workspaces.get(workspaceId);
  if (!workspace) throw new RepositoryError('NOT_FOUND', 'The local workspace does not exist.');
  return workspace;
}
