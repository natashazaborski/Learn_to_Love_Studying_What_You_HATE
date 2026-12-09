import Dexie from 'dexie';
import { describe, expect, it } from 'vitest';
import { DatabaseOpenError, MIGRATIONS, StudyCoachDB, createCourse, initializeWorkspace, openDatabase, type Migration } from './index';
import { uniqueDbName } from '../test/helpers';

const V1 = MIGRATIONS[0]!;

/** A hypothetical v2 that adds an index and back-fills a field. */
const v2 = (upgrade: Migration['upgrade']): Migration => ({
  version: 2,
  stores: { courses: 'id, workspaceId, createdAt, title' },
  upgrade,
});

async function seedV1(name: string) {
  const db = await openDatabase(new StudyCoachDB(name, [V1]));
  const { workspace } = await initializeWorkspace(db);
  const course = await createCourse(db, workspace.id, { title: 'Keep this course' });
  db.close();
  return { workspace, course };
}

describe('schema migrations', () => {
  it('declares strictly increasing versions', () => {
    const versions = MIGRATIONS.map((m) => m.version);
    expect(versions).toEqual([...versions].sort((a, b) => a - b));
    expect(new Set(versions).size).toBe(versions.length);
  });

  it('upgrades an existing database and preserves its data', async () => {
    const name = uniqueDbName();
    const { workspace, course } = await seedV1(name);

    const upgraded = await openDatabase(
      new StudyCoachDB(name, [
        V1,
        v2(async (tx) => {
          await tx.table('courses').toCollection().modify((c: { description: string }) => {
            c.description = c.description || 'migrated';
          });
        }),
      ]),
    );
    expect(upgraded.verno).toBe(2);
    expect((await upgraded.workspaces.toArray()).map((w) => w.id)).toEqual([workspace.id]);
    expect(await upgraded.courses.get(course.id)).toMatchObject({ title: 'Keep this course', description: 'migrated' });
    expect(await upgraded.courses.where('title').equals('Keep this course').count()).toBe(1);
    upgraded.close();
  });

  it('refuses to open data written by a newer app version and leaves it untouched', async () => {
    const name = uniqueDbName();
    await seedV1(name);
    const newer = await openDatabase(new StudyCoachDB(name, [V1, v2(undefined)]));
    newer.close();

    const older = new StudyCoachDB(name, [V1]);
    await expect(openDatabase(older)).rejects.toMatchObject({ kind: 'newer_version' });

    const raw = new Dexie(name);
    await raw.open();
    expect(raw.verno).toBe(2);
    expect(await raw.table('courses').count()).toBe(1);
    raw.close();
  });

  it('rolls back a failed migration without deleting existing data', async () => {
    const name = uniqueDbName();
    const { workspace, course } = await seedV1(name);

    const failing = new StudyCoachDB(name, [
      V1,
      v2(async (tx) => {
        await tx.table('courses').clear(); // partial destructive work…
        throw new Error('simulated migration bug'); // …then failure
      }),
    ]);
    const error = await openDatabase(failing).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(DatabaseOpenError);
    expect((error as DatabaseOpenError).kind).toBe('migration_failed');
    failing.close();

    // The database is still at version 1 with every record intact.
    const raw = new Dexie(name);
    await raw.open();
    expect(raw.verno).toBe(1);
    expect((await raw.table('workspaces').toArray()).map((w: { id: string }) => w.id)).toEqual([workspace.id]);
    expect(await raw.table('courses').get(course.id)).toMatchObject({ title: 'Keep this course' });
    raw.close();

    // And the current app version can still open it normally.
    const reopened = await openDatabase(new StudyCoachDB(name, [V1]));
    expect((await initializeWorkspace(reopened)).workspace.id).toBe(workspace.id);
    reopened.close();
  });
});
