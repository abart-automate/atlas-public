import { describe, expect, it } from 'vitest';
import { createClassRegistry, defineClass } from '../domain/index.ts';
import { sampleRecord } from './__fixtures__/sample-export.ts';
import type { ExportData } from './format/export-format.ts';
import { migrateImport } from './migrate-import.ts';

const thingV1 = defineClass({ id: 'thing', label: 'Thing', version: 1, parts: [] });
const schema = {
  classes: createClassRegistry([{ ...thingV1, version: 3 }]),
  migrations: {
    thing: {
      1: (data: Readonly<Record<string, unknown>>) => ({ ...data, step1: true }),
      2: (data: Readonly<Record<string, unknown>>) => ({ ...data, step2: true }),
    },
  },
};

function data(records: ExportData['records'], userAttributes: ExportData['userAttributes'] = {}) {
  return { records, media: [], userAttributes };
}

describe('migrateImport', () => {
  it('brings older records to the current version and keeps current ones as they are', () => {
    const old = sampleRecord('r1', 'thing', { name: 'Old' }, { schemaVersion: 1 });
    const current = sampleRecord('r2', 'thing', { name: 'New' }, { schemaVersion: 3 });
    const result = migrateImport(data([old, current]), schema);
    if (!result.ok) throw new Error(JSON.stringify(result.problems));
    expect(result.data.records[0]).toEqual({
      ...old,
      schemaVersion: 3,
      data: { name: 'Old', step1: true, step2: true },
    });
    expect(result.data.records[1]).toBe(current);
  });

  it('refuses newer records, unknown classes and their custom fields, asking for an update', () => {
    const result = migrateImport(
      data(
        [sampleRecord('r1', 'thing', {}, { schemaVersion: 4 }), sampleRecord('r2', 'gadget', {})],
        { gadget: [{ id: 'x', label: 'X', type: 'text' }] },
      ),
      schema,
    );
    expect(result).toEqual({
      ok: false,
      problems: [
        {
          message:
            "Record r1: thing data is from version 4, newer than this app's 3; update the app first",
        },
        {
          message: 'Record r2 is of a class this app does not know (gadget); update the app first',
        },
        {
          message:
            'Custom fields for a class this app does not know (gadget); update the app first',
        },
      ],
    });
  });

  it('reports a missing migration without asking for an update', () => {
    const gap = { ...schema, migrations: { thing: {} } };
    const result = migrateImport(
      data([sampleRecord('r1', 'thing', {}, { schemaVersion: 2 })]),
      gap,
    );
    expect(result).toEqual({
      ok: false,
      problems: [{ message: 'Record r1: thing: no migration from version 2' }],
    });
  });
});
