import { describe, expect, it } from 'vitest';
import {
  CLASSES,
  createClassRegistry,
  MIGRATIONS,
  migrateData,
  validateRecord,
  type ClassDefinition,
  type MigrationRegistry,
  type RecordEnvelope,
} from '../../domain/index.ts';
import { testSession } from '../__fixtures__/test-database.ts';
import {
  DATABASE_SCHEMA,
  DATABASE_VERSIONS,
  type AtlasDatabase,
  type DatabaseSchema,
} from '../database.ts';
import { RecordRepository } from '../record-repository.ts';
import { summaryDescription } from '../summaries.ts';
import {
  CLASS_FIXTURES,
  DATABASE_FIXTURES,
  reopened,
  seeded,
  type ClassFixture,
} from './__fixtures__/migration-harness.ts';
import { DATABASE_UPGRADES } from './database-upgrades.ts';

const PROJECT = 'fixture-project';

function repositoryOn(
  db: AtlasDatabase,
  classes = CLASSES,
  migrations: MigrationRegistry = MIGRATIONS,
): RecordRepository {
  return new RecordRepository({ db, session: testSession(), classes, migrations });
}

describe('database fixtures', () => {
  it('exist for every database version before the newest, each holding exactly that version’s stores', () => {
    // The newest version's fixture is frozen once its rows are final, and must be committed
    // before a newer version is added (see the harness); from then on this test requires it.
    const required = DATABASE_VERSIONS.slice(0, -1).map((v) => v.version);
    const have = DATABASE_FIXTURES.map((f) => f.version);
    expect(have.slice(0, required.length)).toEqual(required);
    expect(have.length - required.length).toBeLessThanOrEqual(1);
    for (const fixture of DATABASE_FIXTURES) {
      const stores = Object.keys(
        DATABASE_VERSIONS.filter((v) => v.version <= fixture.version).at(-1)?.stores ?? {},
      );
      expect(Object.keys(fixture.stores).sort(), `v${String(fixture.version)}`).toEqual(
        stores.sort(),
      );
    }
  });

  it('v1 data opens at v2 with empty media and blob stores, every v1 row kept', async () => {
    const v1 = DATABASE_FIXTURES.find((f) => f.version === 1);
    if (v1 === undefined) throw new Error('No v1 fixture');
    const db = reopened(await seeded(v1));
    await db.open();
    expect(db.verno).toBeGreaterThanOrEqual(2);
    expect(await db.media.count()).toBe(0);
    expect(await db.blobs.count()).toBe(0);
    for (const [store, rows] of Object.entries(v1.stores)) {
      expect(await db.table(store).count(), store).toBe(rows.length);
    }
    db.close();
  });

  it('turn fixture blobs back into Blobs with their bytes', async () => {
    const v2 = DATABASE_FIXTURES.find((f) => f.version === 2);
    if (v2 === undefined) throw new Error('No v2 fixture');
    const db = reopened(await seeded(v2));
    const rows = await db.blobs.toArray();
    expect(rows.length).toBe(v2.stores['blobs']?.length);
    const [first] = rows;
    expect(first?.blob).toBeInstanceOf(Blob);
    expect([...new Uint8Array((await first?.blob.arrayBuffer()) ?? new ArrayBuffer(0))]).toEqual([
      0xff, 0xd8, 0xff, 0xe1, 1, 2,
    ]);
    db.close();
  });

  it('upgrade only versions that exist after the first', () => {
    const versions = DATABASE_VERSIONS.map((v) => v.version);
    for (const version of Object.keys(DATABASE_UPGRADES).map(Number)) {
      expect(versions).toContain(version);
      expect(version).toBeGreaterThan(1);
    }
  });

  it('v4 summaries get their record’s description at v5', async () => {
    const v4 = DATABASE_FIXTURES.find((f) => f.version === 4);
    if (v4 === undefined) throw new Error('No v4 fixture');
    const records = (v4.stores['records'] ?? []) as RecordEnvelope[];
    const [described, other] = records.filter((r) => !r.deleted && r.classId !== 'project');
    if (described === undefined || other === undefined) throw new Error('No records');
    const long = 'x'.repeat(300);
    const fixture = {
      ...v4,
      stores: {
        ...v4.stores,
        records: records.map((r) =>
          r.id === described.id
            ? { ...r, data: { ...r.data, description: ' North end ' } }
            : r.id === other.id
              ? { ...r, data: { ...r.data, description: long } }
              : r,
        ),
      },
    };
    const db = reopened(await seeded(fixture));
    await db.open();
    expect((await db.summaries.get(described.id))?.description).toBe('North end');
    expect((await db.summaries.get(other.id))?.description).toBe(summaryDescription(long));
    expect(await repositoryOn(db).checkDerived(PROJECT)).toEqual([]);
    db.close();
  });

  it.each(DATABASE_FIXTURES.map((f) => [f.version, f] as const))(
    'v%i opens with the current app: records read, derived stores agree, nothing is lost',
    async (_version, fixture) => {
      const db = reopened(await seeded(fixture));
      await db.open();
      expect(db.verno).toBe(DATABASE_VERSIONS.at(-1)?.version);
      const repository = repositoryOn(db);

      const stored = fixture.stores['records'] ?? [];
      expect(await db.records.count()).toBe(stored.length);
      for (const definition of CLASSES.all) {
        await repository.list(PROJECT, definition.id, { includeDeleted: true });
        await repository.settings.effectiveDefinition(definition.id);
      }
      expect((await repository.projectIssues(PROJECT)).filter((i) => i.errors.length > 0)).toEqual(
        [],
      );
      // Derived rows written by the older app must match what this one derives; if derivation
      // changes, a database upgrade must rebuild them (and this test says so).
      expect(await repository.checkDerived(PROJECT)).toEqual([]);
      expect(await repository.media.check(PROJECT)).toEqual([]);
      expect((await repository.undo(PROJECT)).length).toBeGreaterThan(0);
      db.close();
    },
  );
});

describe('class fixtures', () => {
  it('exist for every earlier version of every class', () => {
    const have = new Set(CLASS_FIXTURES.map((f) => `${f.classId}.v${String(f.version)}`));
    const missing = CLASSES.all
      .flatMap((definition) =>
        Array.from(
          { length: definition.version - 1 },
          (_, i) => `${definition.id}.v${String(i + 1)}`,
        ),
      )
      .filter((name) => !have.has(name));
    expect(missing).toEqual([]);
  });

  it.each(CLASS_FIXTURES.map((f) => [`${f.classId}.v${String(f.version)}`, f] as const))(
    '%s migrates to valid current data',
    (_name, fixture) => {
      expectMigrates(fixture, CLASSES.get(fixture.classId), MIGRATIONS);
    },
  );
});

/** Every sample of `fixture` migrates to data the current class accepts. */
function expectMigrates(
  fixture: ClassFixture,
  definition: ClassDefinition | undefined,
  migrations: MigrationRegistry,
): void {
  if (definition === undefined) throw new Error(`No class ${fixture.classId}`);
  for (const sample of fixture.samples) {
    const result = migrateData(definition, migrations, sample, fixture.version);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(validateRecord(definition, { id: 'x', data: result.data }).errors).toEqual([]);
  }
}

describe('the harness, proven with trial migrations', () => {
  const [first] = DATABASE_FIXTURES;
  if (first === undefined) throw new Error('No database fixture');
  const latest = DATABASE_VERSIONS.at(-1);
  if (latest === undefined) throw new Error('No database version');

  it('runs a trial database upgrade on stored data', async () => {
    const trial: DatabaseSchema = {
      versions: [
        ...DATABASE_VERSIONS,
        {
          version: latest.version + 1,
          stores: { ...latest.stores, records: `${latest.stores['records'] ?? ''}, classId` },
        },
      ],
      upgrades: {
        ...DATABASE_SCHEMA.upgrades,
        [latest.version + 1]: async (transaction) => {
          await transaction
            .table('settings')
            .toCollection()
            .modify((row: { key: string; value: unknown }) => {
              row.value = { upgraded: row.value };
            });
        },
      },
    };
    const db = reopened(await seeded(first), trial);
    await db.open();
    expect(db.verno).toBe(latest.version + 1);
    expect(await db.records.where('classId').equals('area').count()).toBe(2);
    const settings = await db.settings.toArray();
    expect(settings.length).toBeGreaterThan(0);
    expect(
      settings.every(
        (row) => typeof row.value === 'object' && row.value !== null && 'upgraded' in row.value,
      ),
    ).toBe(true);
    expect(await db.records.count()).toBe(first.stores['records']?.length);
    db.close();
  });

  /** A trial version 2 of Area whose migration marks the name, and the registry holding it. */
  const area = CLASSES.get('area');
  if (area === undefined) throw new Error('No area class');
  const trialClasses = createClassRegistry(
    CLASSES.all.map((definition) =>
      definition.id === 'area' ? { ...area, version: 2 } : definition,
    ),
  );
  const trialMigrations: MigrationRegistry = {
    area: { 1: (data) => ({ ...data, name: `${String(data['name'])} (v2)` }) },
  };

  it('migrates stored records of a trial class version on read, keeping derived stores right', async () => {
    const db = reopened(await seeded(first));
    const repository = repositoryOn(db, trialClasses, trialMigrations);
    const areas = await repository.list(PROJECT, 'area');
    expect(areas.map((a) => [a.schemaVersion, a.data['name']])).toEqual([
      [2, 'Plant (v2)'],
      [2, 'Line 1 (v2)'],
    ]);
    expect(await repository.checkDerived(PROJECT)).toEqual([]);
    db.close();
  });

  it('migrates a trial class fixture to valid data', () => {
    expectMigrates(
      { classId: 'area', version: 1, samples: [{ name: 'Hall', location: 'North' }] },
      trialClasses.get('area'),
      trialMigrations,
    );
  });
});
