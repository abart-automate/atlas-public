import { describe, expect, it } from 'vitest';
import type { FieldDefinition } from '../fields/field-definition.ts';
import {
  classRegistryProblems,
  classShapes,
  ClassRegistryError,
  createClassRegistry,
  shapeBreaks,
} from './class-registry.ts';
import { defineClass, nest } from './define-class.ts';

const base = { required: false, hidden: false } as const;
const name: FieldDefinition = { ...base, id: 'name', type: 'text', label: 'Name' };
const ref = (id: string, target: string, dependsOn?: string): FieldDefinition =>
  dependsOn === undefined
    ? { ...base, id, type: 'reference', label: id, target, multiple: false }
    : { ...base, id, type: 'reference', label: id, target, multiple: false, dependsOn };

const area = defineClass({ id: 'area', label: 'Area', version: 1, parts: [name] });
const panel = defineClass({
  id: 'panel',
  label: 'Panel',
  version: 2,
  parts: [ref('area', 'area'), name, nest('rating', 'Rating', [name])],
});

describe('createClassRegistry', () => {
  it('looks classes up by ID', () => {
    const registry = createClassRegistry([area, panel]);
    expect(registry.get('panel')).toBe(panel);
    expect(registry.get('pump')).toBeUndefined();
    expect(registry.all).toEqual([area, panel]);
  });

  it('rejects links to nothing, listing every problem', () => {
    const broken = defineClass({
      id: 'device',
      label: 'Device',
      version: 1,
      parts: [
        name,
        ref('pump', 'pump'),
        ref('panel', 'panel', 'name'),
        ref('power', 'power', 'zone'),
        { ...base, id: 'cards', type: 'children', label: 'Cards', childClass: 'card' },
      ],
    });
    expect(() => createClassRegistry([area, area])).toThrow(ClassRegistryError);
    expect(classRegistryProblems([area, area])).toEqual(['area: duplicate class']);
    expect(classRegistryProblems([area, panel, broken])).toEqual([
      'device.pump: target class "pump" does not exist',
      'device.panel: depends on "name", which is not a reference in this class',
      'device.power: target class "power" does not exist',
      'device.power: depends on "zone", which is not a reference in this class',
      'device.cards: child class "card" does not exist',
    ]);
  });

  it('needs the filtered class to hold the filter link too', () => {
    const zone = defineClass({ id: 'zone', label: 'Zone', version: 1, parts: [name] });
    const filtered = (filter: string) =>
      defineClass({
        id: 'device',
        label: 'Device',
        version: 1,
        parts: [name, ref('area', filter), ref('panel', 'panel', 'area')],
      });
    expect(classRegistryProblems([area, panel, filtered('area')])).toEqual([]);
    expect(classRegistryProblems([area, zone, panel, filtered('zone')])).toEqual([
      'device.panel: depends on "area", but class "panel" has no "area" link to "zone"',
    ]);
    expect(classRegistryProblems([area, filtered('area'), { ...panel, fields: [name] }])).toEqual([
      'device.panel: depends on "area", but class "panel" has no "area" link to "area"',
    ]);
  });
});

describe('class shapes', () => {
  it('lists each field path with its type, and the version', () => {
    expect(classShapes([panel])).toEqual({
      panel: {
        version: 2,
        fields: { area: 'reference', name: 'text', rating: 'group', 'rating.name': 'text' },
      },
    });
  });

  it('allows additions but reports removals and type changes', () => {
    const shipped = classShapes([area, panel]);
    const grown = defineClass({
      id: 'panel',
      label: 'Panel',
      version: 2,
      parts: [ref('area', 'area'), name, nest('rating', 'Rating', [name]), { ...name, id: 'tag' }],
    });
    expect(shapeBreaks(shipped, classShapes([area, grown]))).toEqual([]);

    const changed = defineClass({
      id: 'panel',
      label: 'Panel',
      version: 2,
      parts: [ref('area', 'area'), { ...name, type: 'longText' }],
    });
    expect(shapeBreaks(shipped, classShapes([changed]))).toEqual([
      'class "area" was removed',
      'panel.name changed type text → longText',
      'panel.rating was removed',
      'panel.rating.name was removed',
    ]);
  });
});
