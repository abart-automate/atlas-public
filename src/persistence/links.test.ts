import { describe, expect, it } from 'vitest';
import { CLASSES, deviceClass, MIGRATIONS, type RecordEnvelope } from '../domain/index.ts';
import { testDatabase, testSession } from './__fixtures__/test-database.ts';
import type { AtlasDatabase } from './database.ts';
import { LinkQueries, linkedPortKey, linkRows, putLinks } from './links.ts';
import { RecordRepository } from './record-repository.ts';

const schema = { classes: CLASSES, migrations: MIGRATIONS };

function stored(
  id: string,
  classId: string,
  data: Record<string, unknown>,
  overrides: Partial<RecordEnvelope> = {},
): RecordEnvelope {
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
    ...overrides,
  };
}

const ethernet = (id: string, vlan: number) =>
  stored(id, 'network', {
    name: id,
    protocol: 'ethernet',
    protocolConfig: { ethernet: { vlanId: { value: vlan } } },
  });
const port = (id: string, networkId: string) => ({ id, number: id, networkId, params: {} });

function repositoryOn(db: AtlasDatabase): RecordRepository {
  return new RecordRepository({ db, session: testSession(), ...schema });
}

describe('linkRows', () => {
  it('stores each link once, keyed from the linking record', () => {
    const device = stored('d1', 'device', { area: ['a1'], panel: ['pn1'] });
    expect(linkRows(device, deviceClass)).toEqual([
      {
        id: 'd1|area||a1|',
        projectId: 'p1',
        kind: 'reference',
        fromRecordId: 'd1',
        fromPath: 'area',
        toRecordId: 'a1',
      },
      {
        id: 'd1|panel||pn1|',
        projectId: 'p1',
        kind: 'reference',
        fromRecordId: 'd1',
        fromPath: 'panel',
        toRecordId: 'pn1',
      },
    ]);
  });
});

describe('putLinks', () => {
  it("replaces a record's links, and drops them when it is tombstoned", async () => {
    const db = testDatabase();
    await putLinks(db, schema, [stored('d1', 'device', { area: ['a1'], panel: ['pn1'] })]);
    await putLinks(db, schema, [stored('d1', 'device', { area: ['a2'] })]);
    expect(await db.links.toCollection().primaryKeys()).toEqual(['d1|area||a2|']);
    await putLinks(db, schema, [stored('d1', 'device', { area: ['a2'] }, { deleted: true })]);
    await putLinks(db, schema, [stored('x1', 'robot', { area: ['a2'] })]);
    expect(await db.links.count()).toBe(0);
  });
});

describe('links kept by the record repository', () => {
  it('follow save, edit and undo, and give the derived switch links', async () => {
    const db = testDatabase();
    const repository = repositoryOn(db);
    const draft = repository.newDraft('p1', 'networkSwitch');
    const saved = await repository.save({
      ...draft,
      data: {
        name: 'SW1',
        switchPorts: [{ id: 'r1', number: '1', vlanId: 1, link: { recordId: 'd1', portId: 'e1' } }],
      },
    });
    expect(saved.ok).toBe(true);
    const links = repository.links;
    expect((await links.switchLinksTo('d1')).map((l) => l.id)).toEqual([
      `${draft.id}|switchPorts|r1|d1|e1`,
    ]);

    await repository.edit(draft.id, 'switchPorts', [
      { id: 'r1', number: '1', vlanId: 1, link: { recordId: 'd2', portId: 'e9' } },
    ]);
    await repository.edit(draft.id, 'area', ['a1']);
    expect(await links.switchLinksTo('d1')).toEqual([]);
    expect(await links.switchLinksTo('d2')).toHaveLength(1);
    expect((await links.linksTo('a1')).map((l) => l.kind)).toEqual(['reference']);
    expect(await links.switchLinksTo('a1')).toEqual([]);

    await repository.undo('p1');
    await repository.undo('p1');
    expect(await links.linksTo('a1')).toEqual([]);
    expect(await links.switchLinksTo('d1')).toHaveLength(1);
  });
});

describe('portCandidates', () => {
  it("offers unlinked ports on the switch port's VLAN, and other switches' ports as uplinks", async () => {
    const db = testDatabase();
    await db.records.bulkAdd([
      ethernet('n10', 10),
      ethernet('n20', 20),
      stored('d1', 'device', { name: 'Drive', ports: [port('e1', 'n10'), port('e2', 'n20')] }),
      stored('d2', 'device', { ports: [port('e3', 'n10'), { id: 'e4' }, null] }),
      stored('s1', 'networkSwitch', {
        name: 'SW1',
        managementPort: [port('m1', 'n10')],
        switchPorts: [
          { id: 'r1', number: '1', link: { recordId: 'd2', portId: 'e3' } },
          { id: 'r2', number: '2', link: { recordId: 's2', portId: 'u3' } },
        ],
      }),
      stored('s2', 'networkSwitch', {
        name: 'SW2',
        switchPorts: [
          { id: 'u1', number: '1', vlanId: 99 },
          { id: 'u2', number: '2', link: { recordId: 'd1', portId: 'e2' } },
          { id: 'u3', number: '3' },
          { number: '4' },
        ],
      }),
      stored('d3', 'device', { ports: [port('e5', 'n10')] }, { deleted: true }),
      stored('d4', 'device', { ports: [port('e6', 'n10')] }, { schemaVersion: 9 }),
      stored('d5', 'device', { ports: [port('e7', 'n10')] }, { projectId: 'p2' }),
    ]);
    const all = await db.records.toArray();
    await putLinks(
      db,
      schema,
      all.filter((r) => r.schemaVersion === 1),
    );
    const queries = new LinkQueries(db, schema);
    const drive = {
      recordId: 'd1',
      classId: 'device',
      recordName: 'Drive',
      fieldPath: 'ports',
      portId: 'e1',
      portNumber: 'e1',
      uplink: false,
      networkId: 'n10',
    };
    const management = {
      recordId: 's1',
      classId: 'networkSwitch',
      recordName: 'SW1',
      fieldPath: 'managementPort',
      portId: 'm1',
      portNumber: 'm1',
      uplink: false,
      networkId: 'n10',
    };
    const uplink = {
      recordId: 's2',
      classId: 'networkSwitch',
      recordName: 'SW2',
      fieldPath: 'switchPorts',
      portId: 'u1',
      portNumber: '1',
      uplink: true,
      vlanId: 99,
    };
    expect(await queries.portCandidates('p1', { switchId: 'sX', vlanId: 10 })).toEqual([
      drive,
      management,
      uplink,
    ]);
    expect(await queries.portCandidates('p1', { switchId: 's1', vlanId: 10 })).toEqual([
      drive,
      uplink,
    ]);
    expect(await queries.portCandidates('p1', { switchId: 's2', vlanId: 30 })).toEqual([]);
    expect(await queries.portCandidates('p1', { switchId: 's1' })).toEqual([uplink]);

    const found = await queries.linkedPorts([
      { recordId: 'd1', portId: 'e1' },
      { recordId: 's2', portId: 'u3' },
      { recordId: 'd1', portId: 'gone' },
      { recordId: 'd3', portId: 'e5' },
      { recordId: 'missing', portId: 'e1' },
    ]);
    expect([...found.entries()]).toEqual([
      [
        linkedPortKey({ recordId: 'd1', portId: 'e1' }),
        { recordId: 'd1', classId: 'device', recordName: 'Drive', portNumber: 'e1' },
      ],
      [
        linkedPortKey({ recordId: 's2', portId: 'u3' }),
        { recordId: 's2', classId: 'networkSwitch', recordName: 'SW2', portNumber: '3' },
      ],
    ]);
  });
});

describe('referenceOptions', () => {
  it('lists targets by name, filtered by the field it depends on', async () => {
    const db = testDatabase();
    const repository = repositoryOn(db);
    const save = async (classId: string, data: Record<string, unknown>) => {
      const draft = repository.newDraft('p1', classId);
      const result = await repository.save({ ...draft, data });
      if (!result.ok) throw new Error('not saved');
      return draft.id;
    };
    const a1 = await save('area', { name: 'Line 1' });
    const a2 = await save('area', { name: 'Line 2' });
    const pB = await save('panel', { name: 'B', area: [a1] });
    const pA = await save('panel', { name: 'A', area: [a1] });
    const pC = await save('panel', { name: 'C', area: [a2] });
    const names = async (path: string, values: Record<string, unknown>, recordId?: string) =>
      (await repository.links.referenceOptions('p1', 'device', path, values, recordId)).map(
        (s) => s.id,
      );

    expect(await names('panel', { area: [a1] })).toEqual([pA, pB]);
    expect(await names('panel', { area: [a2] })).toEqual([pC]);
    expect(await names('panel', {})).toEqual([pA, pB, pC]);
    expect(await names('panel', { area: [] })).toEqual([pA, pB, pC]);
    expect(await names('area', { panel: [pC] })).toEqual([a1, a2]);
    expect(
      (await repository.links.referenceOptions('p1', 'area', 'parentArea', {}, a1)).map(
        (s) => s.id,
      ),
    ).toEqual([a2]);
    await expect(repository.links.referenceOptions('p1', 'device', 'name', {})).rejects.toThrow(
      '"name" is not a reference of device',
    );
    await expect(repository.links.referenceOptions('p1', 'robot', 'area', {})).rejects.toThrow();
  });
});

describe('references', () => {
  it('lists every link to a record, and the children it holds at any depth', async () => {
    const db = testDatabase();
    await db.records.bulkAdd([
      stored('a1', 'area', { name: 'Line 1', parentArea: ['a1'] }),
      stored('a2', 'area', { name: 'Line 2', parentArea: ['a1'] }),
      ethernet('n10', 10),
      stored('c1', 'controller', { name: 'Rack', area: ['a1'], cards: ['k1', 'k2', 'kX'] }),
      stored('k1', 'card', { name: 'Slot 1', type: 'network', ports: [port('e1', 'n10')] }),
      stored('k2', 'card', { name: 'Slot 2' }),
      stored('kX', 'card', { name: 'Gone' }, { deleted: true }),
      stored('d1', 'device', { name: 'Drive', area: ['a1'], ports: [port('e2', 'n10')] }),
      stored('d2', 'device', { name: 'Dead', area: ['a1'] }, { deleted: true }),
      stored('s1', 'networkSwitch', {
        name: 'SW1',
        switchPorts: [{ id: 'r1', number: '1', link: { recordId: 'k1', portId: 'e1' } }],
      }),
    ]);
    const repository = repositoryOn(db);
    await repository.rebuildDerived('p1');
    const { links } = repository;
    const ref = (recordId: string, classId: string, recordName: string) => ({
      recordId,
      classId,
      recordName,
    });

    const area = await links.references('a1');
    expect(area.referencedBy).toEqual([
      {
        ...ref('d1', 'device', 'Drive'),
        kind: 'reference',
        fromPath: 'area',
        toRecordId: 'a1',
        blocksDelete: true,
      },
      {
        ...ref('a2', 'area', 'Line 2'),
        kind: 'reference',
        fromPath: 'parentArea',
        toRecordId: 'a1',
        blocksDelete: true,
      },
      {
        ...ref('c1', 'controller', 'Rack'),
        kind: 'reference',
        fromPath: 'area',
        toRecordId: 'a1',
        blocksDelete: true,
      },
    ]);
    expect(area.children).toEqual([]);

    const network = await links.references('n10');
    expect(network.referencedBy.map((r) => [r.recordId, r.kind, r.fromPath, r.fromRowId])).toEqual([
      ['d1', 'portNetwork', 'ports', 'e2'],
      ['k1', 'portNetwork', 'ports', 'e1'],
    ]);

    const card = await links.references('k1');
    expect(card.referencedBy).toEqual([
      {
        ...ref('c1', 'controller', 'Rack'),
        kind: 'children',
        fromPath: 'cards',
        toRecordId: 'k1',
        blocksDelete: false,
      },
      {
        ...ref('s1', 'networkSwitch', 'SW1'),
        kind: 'switchPort',
        fromPath: 'switchPorts',
        fromRowId: 'r1',
        toRecordId: 'k1',
        toPortId: 'e1',
        blocksDelete: true,
      },
    ]);

    expect((await links.references('c1')).children.map((s) => s.id)).toEqual(['k1', 'k2']);
    expect(await links.references('none')).toEqual({ referencedBy: [], children: [] });
  });

  it('reports a link from a record with no summary, and ends a cycle of children', async () => {
    const db = testDatabase();
    await db.records.bulkAdd([
      stored('c1', 'controller', { name: 'A', cards: ['c2'] }),
      stored('c2', 'controller', { name: 'B', cards: ['c1', 'c3'] }),
      stored('c3', 'controller', { name: 'C', cards: ['c2'] }),
      stored('d1', 'device', { area: ['a1'] }),
    ]);
    const repository = repositoryOn(db);
    await repository.rebuildDerived('p1');
    await db.summaries.delete('d1');

    expect((await repository.links.references('a1')).referencedBy).toEqual([
      {
        recordId: 'd1',
        classId: 'device',
        recordName: '',
        kind: 'reference',
        fromPath: 'area',
        toRecordId: 'a1',
        blocksDelete: true,
      },
    ]);
    expect((await repository.links.references('c1')).children.map((s) => s.id)).toEqual([
      'c2',
      'c3',
    ]);
  });
});
