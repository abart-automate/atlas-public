import { describe, expect, it } from 'vitest';
import { CLASSES, MIGRATIONS } from '../domain/index.ts';
import { testDatabase, testSession } from './__fixtures__/test-database.ts';
import { RecordRepository } from './record-repository.ts';

/** A repository with a Controller `rack` holding no Cards yet. */
async function withController() {
  const db = testDatabase();
  const repository = new RecordRepository({
    db,
    session: testSession(),
    classes: CLASSES,
    migrations: MIGRATIONS,
  });
  const rackDraft = repository.newDraft('p1', 'controller');
  const saved = await repository.save({ ...rackDraft, data: { ...rackDraft.data, name: 'Rack' } });
  if (!saved.ok) throw new Error(JSON.stringify(saved.errors));
  const card = (name: string) => {
    const draft = repository.newDraft('p1', 'card');
    return { ...draft, data: { ...draft.data, name, type: 'io' } };
  };
  return { db, repository, rack: rackDraft.id, card };
}

describe('saveChild', () => {
  it('saves the child and appends it to the parent, as one undo step', async () => {
    const { repository, rack, card } = await withController();
    const first = card('Slot 1');
    const second = card('Slot 2');
    expect((await repository.saveChild(first, { recordId: rack, path: 'cards' })).ok).toBe(true);
    expect((await repository.saveChild(second, { recordId: rack, path: 'cards' })).ok).toBe(true);
    expect((await repository.get(rack))?.data['cards']).toEqual([first.id, second.id]);
    expect(
      (await repository.summariesOf([second.id, 'missing', first.id])).map((s) => s.name),
    ).toEqual(['Slot 2', 'Slot 1']);

    await repository.undo('p1');
    expect((await repository.get(rack))?.data['cards']).toEqual([first.id]);
    expect((await repository.get(second.id))?.deleted).toBe(true);
    expect(await repository.summariesOf([second.id])).toEqual([]);

    await repository.redo('p1');
    expect((await repository.get(rack))?.data['cards']).toEqual([first.id, second.id]);
    expect((await repository.get(second.id))?.deleted).toBe(false);
  });

  it('refuses a child that fails validation, and saves nothing', async () => {
    const { repository, rack, card } = await withController();
    const bad = { ...card('X'), data: { name: 'X', type: 'nope' } };
    const result = await repository.saveChild(bad, { recordId: rack, path: 'cards' });
    expect(result.ok).toBe(false);
    expect(await repository.get(bad.id)).toBeUndefined();
    expect((await repository.get(rack))?.data['cards'] ?? []).toEqual([]);
  });

  it('throws for a field that does not hold children of that class', async () => {
    const { repository, rack, card } = await withController();
    await expect(repository.saveChild(card('A'), { recordId: rack, path: 'name' })).rejects.toThrow(
      'cannot hold',
    );
    const device = repository.newDraft('p1', 'device');
    await expect(repository.saveChild(device, { recordId: rack, path: 'cards' })).rejects.toThrow(
      'cannot hold',
    );
    await expect(
      repository.saveChild({ ...card('B'), projectId: 'p2' }, { recordId: rack, path: 'cards' }),
    ).rejects.toThrow('cannot hold');
  });
});
