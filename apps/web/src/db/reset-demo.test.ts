import { describe, expect, it, vi } from 'vitest';
import { SYNTHETIC_IDS } from '@study-coach/fixtures';
import { EMPTY_PROFILE_CONTENT, RESET_CONFIRMATION, approveProfile, createCourse, getProfile, importSyntheticDemo, resetWorkspace } from './index';
import { openWorkspace } from '../test/helpers';

describe('workspace reset', () => {
  it('refuses to run without the explicit confirmation token', async () => {
    const { db, workspace } = await openWorkspace();
    await createCourse(db, workspace.id, { title: 'Precious' });
    // @ts-expect-error deliberately wrong token
    await expect(resetWorkspace(db, 'yes')).rejects.toMatchObject({ code: 'CONFIRMATION_REQUIRED' });
    expect(await db.courses.count()).toBe(1);
  });

  it('erases every table and starts a new workspace with a different identifier', async () => {
    const { db, workspace } = await openWorkspace();
    await importSyntheticDemo(db, workspace.id);
    await createCourse(db, workspace.id, { title: 'Mine' });

    const fresh = await resetWorkspace(db, RESET_CONFIRMATION);
    expect(fresh.created).toBe(true);
    expect(fresh.workspace.id).not.toBe(workspace.id);
    for (const table of db.tables) {
      const expected = table.name === 'workspaces' || table.name === 'settings' ? 1 : 0;
      expect(await table.count(), table.name).toBe(expected);
    }
  });
});

describe('synthetic demo import', () => {
  it('loads the labelled demo once and is idempotent', async () => {
    const { db, workspace } = await openWorkspace();
    const first = await importSyntheticDemo(db, workspace.id);
    expect(first).toEqual({ alreadyLoaded: false, profileCreated: true });
    const second = await importSyntheticDemo(db, workspace.id);
    expect(second.alreadyLoaded).toBe(true);
    expect(await db.courses.count()).toBe(1);
    expect(await db.concepts.count()).toBe(10);
    expect((await db.courses.get(SYNTHETIC_IDS.course))?.isSynthetic).toBe(true);
    expect((await db.settings.get(workspace.id))?.demoDataLoadedAt).toBeTruthy();
  });

  it('never overwrites an existing real profile', async () => {
    const { db, workspace } = await openWorkspace();
    const mine = await approveProfile(db, workspace.id, {
      content: { ...EMPTY_PROFILE_CONTENT, summary: 'My own profile' },
      source: 'manual',
      personalizationEnabled: false,
      expectedVersion: 0,
      confirmOverwrite: false,
    });
    const result = await importSyntheticDemo(db, workspace.id);
    expect(result.profileCreated).toBe(false);
    expect(await getProfile(db, workspace.id)).toEqual(mine);
  });

  it('is atomic: a failure part-way leaves no demo records behind', async () => {
    const { db, workspace } = await openWorkspace();
    const spy = vi.spyOn(db.evaluations, 'add').mockRejectedValueOnce(new Error('simulated failure'));
    await expect(importSyntheticDemo(db, workspace.id)).rejects.toBeTruthy();
    spy.mockRestore();
    expect(await db.courses.count()).toBe(0);
    expect(await db.concepts.count()).toBe(0);
    expect(await db.profiles.count()).toBe(0);
  });
});
