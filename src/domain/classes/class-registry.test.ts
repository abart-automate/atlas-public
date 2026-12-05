import { describe, expect, it } from 'vitest';
import { classRegistryProblems, classShapes } from '../schema/class-registry.ts';
import { migrationProblems, versionProblems } from '../schema/migrations.ts';
import { CLASSES } from './class-registry.ts';
import { MIGRATIONS } from './migrations.ts';
import shipped from './field-ids.snapshot.json' with { type: 'json' };

describe('shipped classes', () => {
  it('are the ten in the data model, in order', () => {
    expect(CLASSES.all.map((definition) => definition.label)).toEqual([
      'Project',
      'Area',
      'Control Panel',
      'Network',
      'Power',
      'Safety Circuit',
      'Network Switch',
      'Device',
      'Controller',
      'Card',
    ]);
    expect(CLASSES.get('networkSwitch')?.label).toBe('Network Switch');
  });

  it('put every top-level field in exactly one form section', () => {
    for (const definition of CLASSES.all) {
      const inSections = definition.sections.flatMap((section) => section.fieldIds).sort();
      const ids = definition.fields.map((field) => field.id).sort();
      expect(inSections, definition.id).toEqual(ids);
    }
  });

  it('link only to classes that exist', () => {
    expect(classRegistryProblems(CLASSES.all)).toEqual([]);
  });
});

/**
 * The permanent-ID and versioning guard. Field IDs are never renamed or reused once shipped: a
 * structural change (a path removed or its type changed) needs a class version bump and a data
 * migration. `field-ids.snapshot.json` records every shipped class's version, field paths and types.
 */
describe('permanent field IDs and class versions', () => {
  const current = classShapes(CLASSES.all);

  it('change structurally only with a version bump', () => {
    expect(
      versionProblems(shipped as Parameters<typeof versionProblems>[0], current),
      'A shipped field path was removed or changed type. Restore it, or bump the class version ' +
        'and add a data migration.',
    ).toEqual([]);
  });

  it('have a data migration for every version bump', () => {
    expect(migrationProblems(CLASSES.all, MIGRATIONS)).toEqual([]);
  });

  it('are all in the snapshot, so new ones are added deliberately', () => {
    expect(
      current,
      'New field paths or versions. Check new IDs are final, then replace ' +
        'field-ids.snapshot.json with the "received" value below.',
    ).toEqual(shipped);
  });
});
