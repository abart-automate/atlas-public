import { describe, expect, it } from 'vitest';
import { CLASSES, MIGRATIONS } from '../domain/index.ts';
import { testDatabase, testSession } from './__fixtures__/test-database.ts';
import type { AtlasDatabase } from './database.ts';
import { RecordRepository } from './record-repository.ts';

const repositoryOn = (db: AtlasDatabase, userName = 'Tester') =>
  new RecordRepository({
    db,
    session: testSession({ userName }),
    classes: CLASSES,
    migrations: MIGRATIONS,
  });

/** Saves a new project named `name` and returns its ID. */
async function project(repository: RecordRepository, name: string): Promise<string> {
  const draft = repository.newProject();
  const saved = await repository.save({ ...draft, data: { ...draft.data, name } });
  if (!saved.ok) throw new Error(JSON.stringify(saved.errors));
  return draft.id;
}

describe('projects', () => {
  it('lists the live projects in natural order of name', async () => {
    const db = testDatabase();
    const repository = repositoryOn(db);
    expect(await repository.projects()).toEqual([]);
    const p10 = await project(repository, 'Plant 10');
    const p2 = await project(repository, 'plant 2');
    const a = await project(repository, 'Annex');
    // A record of a project is not a project.
    const area = repository.newDraft(p2, 'area');
    expect((await repository.save({ ...area, data: { ...area.data, name: 'Line' } })).ok).toBe(
      true,
    );
    expect((await repository.projects()).map((row) => row.id)).toEqual([a, p2, p10]);
  });

  it('starts a new project whose record ID is the project ID', () => {
    const draft = repositoryOn(testDatabase()).newProject();
    expect(draft.projectId).toBe(draft.id);
    expect(draft.classId).toBe('project');
    expect(draft.data).toMatchObject({ units: 'in' });
  });

  it('deletes a project: tombstones its records and media, keeps blobs, clears its history', async () => {
    const db = testDatabase();
    const repository = repositoryOn(db);
    const keep = await project(repository, 'Keep');
    const gone = await project(repository, 'Gone');
    const area = repository.newDraft(gone, 'area');
    await repository.save({ ...area, data: { ...area.data, name: 'Line' } });
    await repository.edit(area.id, 'location', 'North');
    const added = await repository.media.add(area.id, 'otherMedia', {
      file: new Blob([new Uint8Array([0xff, 0xd8, 1])], { type: 'image/jpeg' }),
      fileName: 'IMG.jpg',
    });
    if (!added.ok) throw new Error('media');
    expect(await db.history.count()).toBeGreaterThan(0);

    await repository.deleteProject(gone);
    expect((await repository.projects()).map((row) => row.id)).toEqual([keep]);
    const records = await db.records.where('projectId').equals(gone).toArray();
    expect(records.map((row) => [row.id, row.deleted, row.stamps['deleted']])).toEqual([
      [gone, true, '2026-12-05T10:00:00.000Z'],
      [area.id, true, '2026-12-05T10:00:00.000Z'],
    ]);
    expect((await db.media.get(added.item.id))?.deleted).toBe(true);
    expect(await db.blobs.get(added.item.blobKey)).toBeDefined();
    expect(await db.history.where('projectId').equals(gone).count()).toBe(0);
    expect(await repository.summaryPage(gone, 'area')).toEqual([]);
    expect(await repository.checkDerived(gone)).toEqual([]);
    expect((await db.records.get(keep))?.deleted).toBe(false);
  });

  it('refuses to delete a project before the user name is set', async () => {
    const db = testDatabase();
    const id = await project(repositoryOn(db), 'Plant');
    await expect(repositoryOn(db, '').deleteProject(id)).rejects.toThrow('user name');
  });
});

describe('current project setting', () => {
  it('remembers the project the app opens on, and forgets it', async () => {
    const { settings } = repositoryOn(testDatabase());
    expect(await settings.currentProject()).toBeUndefined();
    await settings.setCurrentProject('p1');
    expect(await settings.currentProject()).toBe('p1');
    await settings.setCurrentProject(undefined);
    expect(await settings.currentProject()).toBeUndefined();
  });
});

describe('link options', () => {
  it('offers the live records of the target class that the filter allows, by name', async () => {
    const db = testDatabase();
    const repository = repositoryOn(db);
    const projectId = await project(repository, 'Plant');
    const saved = async (classId: string, data: Record<string, unknown>): Promise<string> => {
      const draft = repository.newDraft(projectId, classId);
      const result = await repository.save({ ...draft, data: { ...draft.data, ...data } });
      if (!result.ok) throw new Error(JSON.stringify(result.errors));
      return draft.id;
    };
    const north = await saved('area', { name: 'North' });
    const south = await saved('area', { name: 'South' });
    const p10 = await saved('panel', { name: 'PNL-10', area: [north] });
    const p2 = await saved('panel', { name: 'pnl-2', area: [north] });
    const loose = await saved('panel', { name: 'Loose' });
    const elsewhere = await saved('panel', { name: 'PNL-1', area: [south] });
    const gone = await saved('panel', { name: 'Gone', area: [north] });
    await repository.delete(gone);
    const panel = { target: 'panel', dependsOn: 'area' };

    const ids = async (data: Record<string, unknown>) =>
      (await repository.linkOptions(projectId, panel, data)).map((option) => option.id);
    expect(await ids({ area: [north] })).toEqual([loose, p2, p10]);
    expect(await ids({})).toEqual([loose, elsewhere, p2, p10]);
    expect(await repository.linkOptions(projectId, { target: 'area' }, { area: [north] })).toEqual([
      expect.objectContaining({ id: north, name: 'North' }),
      expect.objectContaining({ id: south, name: 'South' }),
    ]);
  });
});
