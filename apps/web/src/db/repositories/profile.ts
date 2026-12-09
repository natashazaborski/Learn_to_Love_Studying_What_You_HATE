import { LearningProfileSchema, type LearningProfile } from '@study-coach/core';
import { newId, nowIso } from '../../lib/crypto';
import type { StudyCoachDB } from '../database';
import { guard } from '../errors';
import { requireWorkspace } from './workspace';

export type ProfileInput = Omit<LearningProfile, 'id' | 'workspaceId' | 'createdAt' | 'updatedAt'>;

export function getProfile(db: StudyCoachDB, workspaceId: string): Promise<LearningProfile | undefined> {
  return guard(() => db.profiles.where('workspaceId').equals(workspaceId).first());
}

/** Creates the workspace's single learning profile, or replaces its contents while keeping identity. */
export function saveProfile(db: StudyCoachDB, workspaceId: string, input: ProfileInput): Promise<LearningProfile> {
  return guard(() =>
    db.transaction('rw', db.workspaces, db.profiles, async () => {
      await requireWorkspace(db, workspaceId);
      const existing = await db.profiles.where('workspaceId').equals(workspaceId).first();
      const at = nowIso();
      const profile = LearningProfileSchema.parse({
        ...input,
        id: existing?.id ?? newId(),
        workspaceId,
        createdAt: existing?.createdAt ?? at,
        updatedAt: at,
      });
      await db.profiles.put(profile);
      return profile;
    }),
  );
}

export function deleteProfile(db: StudyCoachDB, workspaceId: string): Promise<number> {
  return guard(() => db.profiles.where('workspaceId').equals(workspaceId).delete());
}
