import { ApplicationSettingsSchema, type ApplicationSettings } from '@study-coach/core';
import { nowIso } from '../../lib/crypto';
import type { StudyCoachDB } from '../database';
import { RepositoryError, guard } from '../errors';

export type SettingsPatch = Partial<Omit<ApplicationSettings, 'workspaceId' | 'createdAt' | 'updatedAt'>>;

export function getSettings(db: StudyCoachDB, workspaceId: string): Promise<ApplicationSettings | undefined> {
  return guard(() => db.settings.get(workspaceId));
}

/**
 * Updates settings. The strict schema rejects unknown fields, so nothing
 * outside the declared shape (an API key, for example) can be persisted here.
 */
export function updateSettings(db: StudyCoachDB, workspaceId: string, patch: SettingsPatch): Promise<ApplicationSettings> {
  return guard(() =>
    db.transaction('rw', db.settings, async () => {
      const current = await db.settings.get(workspaceId);
      if (!current) throw new RepositoryError('NOT_FOUND', 'Settings not found for this workspace.');
      const next = ApplicationSettingsSchema.parse({ ...current, ...patch, workspaceId, updatedAt: nowIso() });
      await db.settings.put(next);
      return next;
    }),
  );
}
