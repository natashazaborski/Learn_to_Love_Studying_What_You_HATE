import { MIGRATIONS, StudyCoachDB, initializeWorkspace, openDatabase, type Migration } from '../db';

/** Each test gets its own uniquely named in-memory database. */
export function uniqueDbName(): string {
  return `test-${crypto.randomUUID()}`;
}

export async function openTestDb(name: string = uniqueDbName(), migrations: readonly Migration[] = MIGRATIONS) {
  return openDatabase(new StudyCoachDB(name, migrations));
}

export async function openWorkspace(name?: string) {
  const db = await openTestDb(name);
  const boot = await initializeWorkspace(db);
  return { db, ...boot };
}
