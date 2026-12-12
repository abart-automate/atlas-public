import { describe, expect, it } from 'vitest';
import { CLASSES, MIGRATIONS, type RecordEnvelope } from '../domain/index.ts';
import { testDatabase, testSession } from './__fixtures__/test-database.ts';
import type { AtlasDatabase } from './database.ts';
import { RecordRepository } from './record-repository.ts';

function stored(id: string, classId: string, data: Record<string, unknown>): RecordEnvelope {
  return {
    id,
    projectId: 'p1',
    classId,
    schemaVersion: 1,
    data,
    userData: {},
    createdAt: '2026-01-01T00:00:00.000Z',
    createdBy: 'Ann',
    updatedAt: '2026-01-01T00:00:00.000Z',
    updatedBy: 'Ann',
    deviceId: 'device-0',
    stamps: {},
    deleted: false,
  };
}

const port = (id: string, networkId: string) => ({ id, number: id, networkId, params: {} });
const at = '2026-12-05T10:00:00.000Z';

/** A small site: two Areas, a Network, a Device on it, a Controller with two Cards, a switch. */
async function site(): Promise<{ db: AtlasDatabase; repository: RecordRepository }> {
  const db = testDatabase();
  await db.records.bulkAdd([
    stored('a1', 'area', { name: 'Line 1' }),
    stored('a2', 'area', { name: 'Line 2' }),
    stored('n1', 'network', { name: 'Plant', protocol: 'ethernet' }),
    stored('n2', 'network', { name: 'Office', protocol: 'ethernet' }),
    stored('d1', 'device', { name: 'Drive', area: ['a1'], ports: [port('e1', 'n1')] }),
    stored('c1', 'controller', { name: 'Rack', area: ['a1'], cards: ['k1', 'k2'] }),
    stored('k1', 'card', { name: 'Slot 1', type: 'network', ports: [port('e2', 'n1')] }),
    stored('k2', 'card', { name: 'Slot 2', type: 'io' }),
    stored('s1', 'networkSwitch', {
      name: 'SW1',
      switchPorts: [{ id: 'r1', number: '1', link: { recordId: 'd1', portId: 'e1' } }],
    }),
  ]);
  const repository = new RecordRepository({
    db,
    session: testSession(),
    classes: CLASSES,
    migrations: MIGRATIONS,
  });
  await repository.rebuildDerived('p1');
  return { db, repository };
}

describe('delete', () => {
  it('is refused while another record links to it, with the preview saying why', async () => {
    const { repository } = await site();
    const result = await repository.delete('a1');
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.preview.deleted.map((s) => s.id)).toEqual(['a1']);
    expect(result.preview.blockers.map((r) => [r.recordId, r.fromPath])).toEqual([
      ['d1', 'area'],
      ['c1', 'area'],
    ]);
    expect((await repository.get('a1'))?.deleted).toBe(false);
    expect(await repository.undo('p1')).toEqual([]);
  });

  it('tombstones a record once its references are reassigned, and undoes as one step', async () => {
    const { db, repository } = await site();
    const moved = await repository.reassign('a1', 'a2');
    expect(moved).toMatchObject({ ok: true, warnings: [] });
    expect((await repository.get('d1'))?.data['area']).toEqual(['a2']);
    expect((await repository.get('c1'))?.data['area']).toEqual(['a2']);

    const result = await repository.delete('a1');
    expect(result.ok).toBe(true);
    const a1 = await repository.get('a1');
    expect(a1).toMatchObject({ deleted: true, updatedBy: 'Tester', stamps: { deleted: at } });
    expect(await db.summaries.get('a1')).toBeUndefined();
    expect(await repository.list('p1', 'area')).toHaveLength(1);
    expect(await repository.checkDerived('p1')).toEqual([]);

    expect((await repository.undo('p1')).map((r) => r.id)).toEqual(['a1']);
    expect((await repository.get('a1'))?.deleted).toBe(false);
    expect(await db.summaries.get('a1')).toBeDefined();
    expect((await repository.undo('p1')).map((r) => r.id).sort()).toEqual(['c1', 'd1']);
    expect((await repository.get('d1'))?.data['area']).toEqual(['a1']);
    expect(await repository.checkDerived('p1')).toEqual([]);
  });

  it('takes children only when asked, all in one step', async () => {
    const { repository } = await site();
    const refused = await repository.delete('c1');
    expect(refused.ok).toBe(false);
    if (refused.ok) return;
    expect(refused.preview.deleted.map((s) => s.id)).toEqual(['c1', 'k1', 'k2']);
    expect(refused.preview.blockers).toEqual([]);

    const result = await repository.delete('c1', { withChildren: true });
    expect(result.ok && result.deleted.map((r) => r.id)).toEqual(['c1', 'k1', 'k2']);
    expect(await repository.list('p1', 'card')).toEqual([]);
    expect((await repository.rollup('p1', 'a1')).counts).toEqual({ device: 1 });

    expect((await repository.undo('p1')).map((r) => r.id)).toEqual(['k2', 'k1', 'c1']);
    expect(await repository.list('p1', 'card')).toHaveLength(2);
    expect(await repository.checkDerived('p1')).toEqual([]);
  });

  it("takes a deleted child off its parent's list, which does not block it", async () => {
    const { repository } = await site();
    const result = await repository.delete('k2');
    expect(result.ok && result.unlisted.map((r) => [r.id, r.data['cards']])).toEqual([
      ['c1', ['k1']],
    ]);
    expect((await repository.get('c1'))?.stamps['cards']).toBe(at);

    await repository.undo('p1');
    expect((await repository.get('c1'))?.data['cards']).toEqual(['k1', 'k2']);
    expect((await repository.get('k2'))?.deleted).toBe(false);
    await repository.redo('p1');
    expect((await repository.get('c1'))?.data['cards']).toEqual(['k1']);
    expect(await repository.checkDerived('p1')).toEqual([]);
  });

  it("is blocked by a link to one of its children, and by a port's Network", async () => {
    const { repository } = await site();
    await repository.edit('s1', 'switchPorts', [
      { id: 'r1', number: '1', link: { recordId: 'k1', portId: 'e2' } },
    ]);
    const controller = await repository.delete('c1', { withChildren: true });
    expect(!controller.ok && controller.preview.blockers.map((r) => r.recordId)).toEqual(['s1']);

    const network = await repository.links.deletePreview('n1');
    expect(network.blockers.map((r) => [r.recordId, r.kind, r.fromRowId])).toEqual([
      ['d1', 'portNetwork', 'e1'],
      ['k1', 'portNetwork', 'e2'],
    ]);
  });

  it('refuses a record that is not live', async () => {
    const { repository } = await site();
    await repository.delete('k2');
    await expect(repository.delete('k2')).rejects.toThrow('Record k2 is deleted');
    await expect(repository.delete('none')).rejects.toThrow('No record none');
    await expect(repository.links.deletePreview('k2')).rejects.toThrow('Record k2 is not live');
  });
});

describe('reassign', () => {
  it('moves ports to another Network and unlinks switch ports, as one step', async () => {
    const { repository } = await site();
    const result = await repository.reassign('n1', 'n2');
    expect(result.ok && result.changed.map((r) => r.id).sort()).toEqual(['d1', 'k1']);
    expect((await repository.get('d1'))?.data['ports']).toEqual([port('e1', 'n2')]);

    const unlinked = await repository.reassign('d1', undefined);
    expect(unlinked.ok && unlinked.changed.map((r) => r.id)).toEqual(['s1']);
    expect((await repository.get('s1'))?.data['switchPorts']).toEqual([{ id: 'r1', number: '1' }]);
    expect((await repository.links.deletePreview('d1')).blockers).toEqual([]);

    await repository.undo('p1');
    expect(await repository.links.switchLinksTo('d1')).toHaveLength(1);
    expect(await repository.checkDerived('p1')).toEqual([]);
  });

  it("clears references, leaves a parent's children link, and writes nothing with none", async () => {
    const { repository } = await site();
    const cleared = await repository.reassign('n1', undefined);
    expect(cleared.ok).toBe(true);
    expect((await repository.get('k1'))?.data['ports']).toEqual([port('e2', '')]);

    const child = await repository.reassign('k2', undefined);
    expect(child).toEqual({ ok: true, changed: [], warnings: [] });
    expect((await repository.get('c1'))?.data['cards']).toEqual(['k1', 'k2']);
    expect((await repository.undo('p1')).map((r) => r.id).sort()).toEqual(['d1', 'k1']);
  });

  it('is stopped by a validation error in any changed record', async () => {
    const { db, repository } = await site();
    await db.records.update('d1', { data: { name: 7, area: ['a1'] } });
    const result = await repository.reassign('a1', 'a2');
    expect(result.ok).toBe(false);
    expect((await repository.get('c1'))?.data['area']).toEqual(['a1']);
  });

  it('refuses a target that is not another live record of the same class', async () => {
    const { repository } = await site();
    await repository.delete('k2');
    await expect(repository.reassign('a1', 'n1')).rejects.toThrow('not another live area');
    await expect(repository.reassign('a1', 'a1')).rejects.toThrow('not another live area');
    await expect(repository.reassign('k1', 'k2')).rejects.toThrow('not another live card');
    await expect(repository.reassign('k2', 'k1')).rejects.toThrow('Record k2 is deleted');
  });
});
