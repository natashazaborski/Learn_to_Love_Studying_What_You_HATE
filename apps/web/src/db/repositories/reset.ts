import type { StudyCoachDB } from '../database';
import { RepositoryError, guard } from '../errors';
import { initializeWorkspace, type WorkspaceBootstrap } from './workspace';

/** Callers must pass this exact token, which the UI only supplies after the user confirms. */
export const RESET_CONFIRMATION = 'RESET_LOCAL_WORKSPACE' as const;

/**
 * Permanently erases all local study data in one transaction, then creates a
 * fresh workspace with a new identifier. Irreversible.
 */
export async function resetWorkspace(
  db: StudyCoachDB,
  confirmation: typeof RESET_CONFIRMATION,
): Promise<WorkspaceBootstrap> {
  if (confirmation !== RESET_CONFIRMATION) {
    throw new RepositoryError('CONFIRMATION_REQUIRED', 'Resetting local data requires explicit confirmation.');
  }
  await guard(() =>
    db.transaction('rw', db.tables, async () => {
      for (const table of db.tables) await table.clear();
    }),
  );
  return initializeWorkspace(db);
}
