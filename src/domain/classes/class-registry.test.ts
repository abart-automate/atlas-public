import { describe, expect, it } from 'vitest';
import { classRegistryProblems, classShapes, shapeBreaks } from '../schema/class-registry.ts';
import { CLASSES } from './class-registry.ts';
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
 * The permanent-ID guard. Field IDs are never renamed or reused once shipped: a structural change
 * needs a data migration. `field-ids.snapshot.json` records every shipped class's field paths and
 * types.
 */
describe('permanent field IDs', () => {
  const current = classShapes(CLASSES.all);

  it('keep every shipped path, with its type', () => {
    expect(
      shapeBreaks(shipped as Parameters<typeof shapeBreaks>[0], current),
      'A shipped field path was removed or changed type. Restore it, or add a data migration ' +
        'and bump the class version.',
    ).toEqual([]);
  });

  it('are all in the snapshot, so new ones are added deliberately', () => {
    expect(
      current,
      'New field paths. Check their IDs are final, then replace field-ids.snapshot.json with ' +
        'the "received" value below.',
    ).toEqual(shipped);
  });
});
