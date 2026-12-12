import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { AtlasDatabase, DATABASE_NAME, DATABASE_VERSIONS } from './database.ts';

/** A fresh database on its own fake IndexedDB. */
function freshDatabase(): AtlasDatabase {
  return new AtlasDatabase(DATABASE_NAME, { indexedDB: new IDBFactory(), IDBKeyRange });
}

describe('the database', () => {
  it('has exactly these stores and indexes, so a schema change is deliberate', async () => {
    const db = freshDatabase();
    await db.open();
    const stores: Record<string, string[]> = Object.fromEntries(
      db.tables
        .map((table): [string, string[]] => [
          table.name,
          [table.schema.primKey.src, ...table.schema.indexes.map((index) => index.src)],
        ])
        .sort(([a], [b]) => a.localeCompare(b)),
    );
    expect(stores).toEqual({
      history: ['++seq', '[projectId+seq]', 'recordId'],
      blobs: ['key'],
      exportStaging: ['key', 'exportId'],
      links: ['id', 'projectId', 'fromRecordId', 'toRecordId', '[toRecordId+toPortId]'],
      media: ['id', 'projectId', 'recordId', '[recordId+slotPath]'],
      records: ['id', 'projectId', '[projectId+classId]'],
      rollups: ['scopeId', 'projectId'],
      settings: ['key'],
      summaries: [
        'id',
        '[projectId+classId]',
        '[projectId+areaId]',
        '[projectId+panelId]',
        '[projectId+classId+sortKey+id]',
      ],
      userAttributes: ['classId'],
    });
    expect(db.verno).toBe(DATABASE_VERSIONS.at(-1)?.version);
    db.close();
  });

  it('keeps its versions append-only: numbered from 1 in order, version 1 unchanged', () => {
    expect(DATABASE_VERSIONS.map(({ version }) => version)).toEqual(
      DATABASE_VERSIONS.map((_, index) => index + 1),
    );
    expect(DATABASE_VERSIONS[0]).toEqual({
      version: 1,
      stores: {
        records: 'id, projectId, [projectId+classId]',
        summaries: 'id, [projectId+classId], [projectId+areaId], [projectId+panelId]',
        links: 'id, projectId, fromRecordId, toRecordId, [toRecordId+toPortId]',
        rollups: 'scopeId, projectId',
        history: '++seq, [projectId+seq], recordId',
        settings: 'key',
        userAttributes: 'classId',
      },
    });
  });

  it('answers the queries its indexes are for', async () => {
    const db = freshDatabase();
    await db.links.bulkAdd([
      {
        id: 'd1|panel|||p1|',
        projectId: 'pr',
        kind: 'reference',
        fromRecordId: 'd1',
        fromPath: 'panel',
        toRecordId: 'p1',
      },
      {
        id: 's1|switchPorts|r1|d1|e1',
        projectId: 'pr',
        kind: 'switchPort',
        fromRecordId: 's1',
        fromPath: 'switchPorts',
        fromRowId: 'r1',
        toRecordId: 'd1',
        toPortId: 'e1',
      },
    ]);
    expect(await db.links.where('toRecordId').equals('p1').primaryKeys()).toEqual([
      'd1|panel|||p1|',
    ]);
    expect(await db.links.where('[toRecordId+toPortId]').equals(['d1', 'e1']).count()).toBe(1);

    await db.history.bulkAdd([
      {
        projectId: 'pr',
        step: 's',
        recordId: 'd1',
        fieldPath: 'name',
        before: '',
        after: 'A',
        at: 't',
      },
      {
        projectId: 'pr',
        step: 's',
        recordId: 'd1',
        fieldPath: 'name',
        before: 'A',
        after: 'B',
        at: 't',
      },
    ]);
    const latest = await db.history
      .where('[projectId+seq]')
      .between(['pr', -Infinity], ['pr', Infinity])
      .last();
    expect(latest?.after).toBe('B');
    db.close();
  });
});
