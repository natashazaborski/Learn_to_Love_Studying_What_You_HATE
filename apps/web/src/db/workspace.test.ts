import { describe, expect, it } from 'vitest';
import { StudyCoachDB, getSettings, initializeWorkspace, openDatabase, updateSettings } from './index';
import { RepositoryError } from './errors';
import { openTestDb, uniqueDbName } from '../test/helpers';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe('workspace initialization', () => {
  it('creates a workspace with a random v4 UUID and default settings on first run', async () => {
    const db = await openTestDb();
    const boot = await initializeWorkspace(db);
    expect(boot.created).toBe(true);
    expect(boot.workspace.id).toMatch(UUID);
    expect(boot.settings).toMatchObject({ workspaceId: boot.workspace.id, theme: 'system', persistentStorageGranted: null });
    expect(await db.workspaces.count()).toBe(1);
  });

  it('keeps the same workspace identity across repeated initialization and reopened connections (reloads)', async () => {
    const name = uniqueDbName();
    const first = await initializeWorkspace(await openTestDb(name));
    const again = await initializeWorkspace(await openTestDb(name));
    const third = await initializeWorkspace(await openTestDb(name));
    expect(again.created).toBe(false);
    expect(again.workspace.id).toBe(first.workspace.id);
    expect(third.workspace.id).toBe(first.workspace.id);
  });

  it('creates exactly one workspace when two tabs initialize concurrently', async () => {
    const name = uniqueDbName();
    const [tabA, tabB] = await Promise.all([openTestDb(name), openTestDb(name)]);
    const [a, b] = await Promise.all([initializeWorkspace(tabA), initializeWorkspace(tabB)]);
    expect(a.workspace.id).toBe(b.workspace.id);
    expect([a.created, b.created].filter(Boolean)).toHaveLength(1);
    expect(await tabA.workspaces.count()).toBe(1);
  });

  it('never replaces a corrupted workspace record', async () => {
    const db = await openTestDb();
    await db.workspaces.add({ id: 'not-a-uuid', schemaVersion: 1, createdAt: 'bad', updatedAt: 'bad' });
    await expect(initializeWorkspace(db)).rejects.toMatchObject({ code: 'CORRUPTED_DATA' });
    expect(await db.workspaces.toArray()).toEqual([{ id: 'not-a-uuid', schemaVersion: 1, createdAt: 'bad', updatedAt: 'bad' }]);
  });

  it('repairs missing settings without touching the workspace', async () => {
    const db = await openTestDb();
    const { workspace } = await initializeWorkspace(db);
    await db.settings.clear();
    const again = await initializeWorkspace(db);
    expect(again.workspace).toEqual(workspace);
    expect(await getSettings(db, workspace.id)).toBeDefined();
  });

  it('rejects settings patches that try to persist undeclared fields such as an API key', async () => {
    const db = await openTestDb();
    const { workspace } = await initializeWorkspace(db);
    const patch = { groqApiKey: 'gsk_should_never_be_stored' } as unknown as Parameters<typeof updateSettings>[2];
    await expect(updateSettings(db, workspace.id, patch)).rejects.toBeInstanceOf(RepositoryError);
    const stored = JSON.stringify(await db.settings.toArray());
    expect(stored).not.toContain('gsk_should_never_be_stored');
  });

  it('reports a typed error instead of crashing when IndexedDB is missing', async () => {
    const original = globalThis.indexedDB;
    // @ts-expect-error simulate a browser without IndexedDB
    delete globalThis.indexedDB;
    try {
      await expect(openDatabase(new StudyCoachDB(uniqueDbName()))).rejects.toMatchObject({ kind: 'unavailable' });
    } finally {
      globalThis.indexedDB = original;
    }
  });
});
