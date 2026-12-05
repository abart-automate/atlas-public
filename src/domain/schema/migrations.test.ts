import { describe, expect, it } from 'vitest';
import type { FieldDefinition } from '../fields/field-definition.ts';
import { classShapes } from './class-registry.ts';
import { defineClass } from './define-class.ts';
import {
  migrateData,
  migrationProblems,
  versionProblems,
  type MigrationRegistry,
} from './migrations.ts';

const text = (id: string): FieldDefinition => ({
  id,
  type: 'text',
  label: id,
  required: false,
  hidden: false,
});
const panelAt = (version: number, ...fields: FieldDefinition[]) =>
  defineClass({ id: 'panel', label: 'Panel', version, parts: fields });

/** v1 → v2 renamed `tag` to `name`; v2 → v3 trims it. */
const migrations: MigrationRegistry = {
  panel: {
    1: ({ tag, ...rest }) => ({ ...rest, name: tag }),
    2: (data) => ({ ...data, name: typeof data['name'] === 'string' ? data['name'].trim() : '' }),
  },
};

describe('migrationProblems', () => {
  it('needs a migration from every earlier version', () => {
    expect(migrationProblems([panelAt(3, text('name'))], migrations)).toEqual([]);
    expect(migrationProblems([panelAt(1, text('name'))], {})).toEqual([]);
    expect(migrationProblems([panelAt(3, text('name'))], { panel: { 2: (d) => d } })).toEqual([
      'panel: no migration from version 1 to 2',
    ]);
  });

  it('rejects migrations for unknown classes or versions that are not earlier', () => {
    expect(
      migrationProblems([panelAt(2, text('name'))], {
        ...migrations,
        pump: { 1: (data) => data },
      }),
    ).toEqual([
      'panel: migration from version 2, which is not earlier',
      'pump: migrations for a class that does not exist',
    ]);
  });
});

describe('versionProblems', () => {
  const shipped = classShapes([panelAt(1, text('tag'), text('notes'))]);

  it('allows additions at the same version and structural changes with a bump', () => {
    expect(
      versionProblems(shipped, classShapes([panelAt(1, text('tag'), text('notes'), text('x'))])),
    ).toEqual([]);
    expect(versionProblems(shipped, classShapes([panelAt(2, text('name'))]))).toEqual([]);
    expect(versionProblems(shipped, {})).toEqual([]);
  });

  it('reports a structural change without a bump, and a version going down', () => {
    expect(
      versionProblems(shipped, classShapes([panelAt(1, text('name'), text('notes'))])),
    ).toEqual(['panel.tag was removed without a version bump']);
    const later = classShapes([panelAt(3, text('name'))]);
    expect(versionProblems(later, classShapes([panelAt(2, text('name'))]))).toEqual([
      'panel: version went down from 3',
    ]);
  });
});

describe('migrateData', () => {
  const panel = panelAt(3, text('name'));

  it('migrates step by step from any earlier version, without mutating the input', () => {
    const old = Object.freeze({ tag: ' MCC-1 ', notes: 'n' });
    expect(migrateData(panel, migrations, old, 1)).toEqual({
      ok: true,
      data: { notes: 'n', name: 'MCC-1' },
    });
    expect(migrateData(panel, migrations, { name: ' A ' }, 2)).toEqual({
      ok: true,
      data: { name: 'A' },
    });
    expect(migrateData(panel, migrations, { name: 'A' }, 3)).toEqual({
      ok: true,
      data: { name: 'A' },
    });
  });

  it('refuses data from a newer version, and a missing step', () => {
    expect(migrateData(panel, migrations, {}, 4)).toEqual({
      ok: false,
      reason: "panel data is from version 4, newer than this app's 3",
    });
    expect(migrateData(panel, {}, {}, 2)).toEqual({
      ok: false,
      reason: 'panel: no migration from version 2',
    });
  });
});
