import { describe, expect, it } from 'vitest';
import type { FieldDefinition, TextField } from '../fields/field-definition.ts';
import {
  ClassDefinitionError,
  defineClass,
  include,
  nest,
  type ClassSpec,
  type SharedGroup,
} from './define-class.ts';
import { findField, walkFields } from './field-tree.ts';

const text = (id: string, required = false): TextField => ({
  id,
  type: 'text',
  label: id,
  required,
  hidden: false,
});

const identity: SharedGroup = {
  id: 'identity',
  label: 'Identity',
  version: 1,
  fields: [text('name', true), text('notes')],
};
const rating: SharedGroup = {
  id: 'rating',
  label: 'Rating',
  version: 2,
  fields: [text('voltage'), text('phase'), text('amperage')],
};
const placement: SharedGroup = {
  id: 'placement',
  label: 'Placement',
  version: 1,
  fields: [text('area'), text('panel'), text('power')],
};

/** The problems `defineClass` reports for `spec`. */
function problemsOf(spec: ClassSpec): readonly string[] {
  try {
    defineClass(spec);
  } catch (error) {
    if (error instanceof ClassDefinitionError) return error.problems;
    throw error;
  }
  return [];
}

const paths = (fields: readonly FieldDefinition[]) => {
  const found: string[] = [];
  walkFields(fields, (path) => found.push(path));
  return found;
};

describe('defineClass', () => {
  const panel = defineClass({
    id: 'panel',
    label: 'Control Panel',
    version: 1,
    parts: [
      include(placement, ['area']),
      include(identity),
      text('location'),
      nest(
        'nameplate',
        'Nameplate',
        [include(rating, ['voltage', 'amperage']), text('nemaRating')],
        {
          required: true,
        },
      ),
    ],
    overrides: {
      area: { required: true },
      'nameplate.amperage': { label: 'FLA', required: true },
      notes: { hidden: true },
    },
  });

  it('composes groups, subsets, extra fields and nested groups in order', () => {
    expect(paths(panel.fields)).toEqual([
      'area',
      'name',
      'notes',
      'location',
      'nameplate',
      'nameplate.voltage',
      'nameplate.amperage',
      'nameplate.nemaRating',
    ]);
  });

  it('records the shared groups and versions it was built from', () => {
    expect(panel.groups).toEqual({ placement: 1, identity: 1, rating: 2 });
    expect(panel).toMatchObject({ id: 'panel', label: 'Control Panel', version: 1 });
  });

  it('makes a section per shared group and nested group, plus one for its own fields', () => {
    expect(panel.sections).toEqual([
      { id: 'placement', label: 'Placement', fieldIds: ['area'] },
      { id: 'identity', label: 'Identity', fieldIds: ['name', 'notes'] },
      { id: 'details', label: 'Details', fieldIds: ['location'] },
      { id: 'nameplate', label: 'Nameplate', fieldIds: ['nameplate'] },
    ]);
  });

  it('merges a section used twice, skips an empty one and rejects a clash', () => {
    const spread = defineClass({
      id: 'device',
      label: 'Device',
      version: 1,
      parts: [
        text('tag'),
        include(placement, ['area']),
        include(placement, []),
        include(identity),
        text('location'),
        include(placement, ['power']),
      ],
    });
    expect(spread.sections.map(({ id, fieldIds }) => [id, fieldIds])).toEqual([
      ['details', ['tag', 'location']],
      ['placement', ['area', 'power']],
      ['identity', ['name', 'notes']],
    ]);
    expect(
      problemsOf({
        id: 'device',
        label: 'Device',
        version: 1,
        parts: [include(identity), nest('identity', 'Identity', [text('tag')])],
      }),
    ).toContain('section "identity" would hold both group identity and nest identity');
  });

  it('applies overrides by path without changing the shared group', () => {
    expect(findField(panel.fields, 'nameplate.amperage')).toMatchObject({
      label: 'FLA',
      required: true,
    });
    expect(findField(panel.fields, 'notes')).toMatchObject({ hidden: true });
    expect(findField(panel.fields, 'area')).toMatchObject({ required: true });
    expect(rating.fields[2]).toEqual(text('amperage'));
    expect(placement.fields[0]?.required).toBe(false);
  });

  it('makes nested groups optional unless asked', () => {
    expect(findField(panel.fields, 'nameplate')).toMatchObject({ type: 'group', required: true });
    const plain = defineClass({
      id: 'c',
      label: 'C',
      version: 1,
      parts: [nest('g', 'G', [text('x')])],
    });
    expect(plain.fields[0]).toMatchObject({ required: false, hidden: false });
  });

  it('finds nothing at an unknown path', () => {
    expect(findField(panel.fields, 'nameplate.phase')).toBeUndefined();
  });

  it('reports every problem at once', () => {
    const error = (() => {
      try {
        defineClass({
          id: 'broken',
          label: 'Broken',
          version: 0,
          parts: [include(identity), text('name'), include(rating, ['watts'])],
          overrides: { 'nameplate.voltage': { label: 'V' } },
        });
      } catch (caught) {
        return caught;
      }
      return undefined;
    })();
    expect(error).toBeInstanceOf(ClassDefinitionError);
    expect((error as ClassDefinitionError).problems).toEqual([
      'group "rating" has no field "watts"',
      'override "nameplate.voltage" matches no field',
      'duplicate field "name"',
      'version must be a whole number, 1 or more',
    ]);
    expect((error as ClassDefinitionError).message).toContain('Class "broken" is not sound');
  });

  it('rejects the same field path twice inside a nested group', () => {
    expect(
      problemsOf({
        id: 'c',
        label: 'C',
        version: 1,
        parts: [nest('input', 'Input', [include(rating), text('phase')])],
      }),
    ).toEqual(['input: duplicate field "phase"']);
  });

  it('rejects groups nested more than two levels', () => {
    const deep = nest('a', 'A', [nest('b', 'B', [nest('c', 'C', [text('x')])])]);
    expect(problemsOf({ id: 'c', label: 'C', version: 1, parts: [deep] })).toEqual([
      'a.b.c: groups nest at most 2 levels',
    ]);
  });

  it('rejects one group used at two versions', () => {
    const newer: SharedGroup = { ...identity, version: 2 };
    expect(
      problemsOf({
        id: 'c',
        label: 'C',
        version: 1,
        parts: [include(identity, ['name']), nest('g', 'G', [include(newer, ['notes'])])],
      }),
    ).toEqual(['group "identity" is used at versions 1 and 2']);
  });

  it('puts an inclusion condition on every included field', () => {
    const kind = {
      id: 'kind',
      type: 'enum',
      label: 'Kind',
      required: true,
      hidden: false,
      options: [{ value: 'io', label: 'IO' }],
    } as const;
    const when = { path: 'kind', values: ['io'] };
    const card = defineClass({
      id: 'c',
      label: 'C',
      version: 1,
      parts: [kind, include(rating, ['voltage', 'phase'], when), include(identity, ['name'])],
    });
    expect(card.fields.map((field) => [field.id, field.when])).toEqual([
      ['kind', undefined],
      ['voltage', when],
      ['phase', when],
      ['name', undefined],
    ]);
    expect(rating.fields[0]?.when).toBeUndefined();
  });

  it('lets a reference allow many records, and only a reference', () => {
    const link = {
      id: 'power',
      type: 'reference',
      label: 'Power',
      target: 'power',
      multiple: false,
      required: false,
      hidden: false,
    } as const;
    const device = defineClass({
      id: 'd',
      label: 'D',
      version: 1,
      parts: [link],
      overrides: { power: { multiple: true } },
    });
    expect(findField(device.fields, 'power')).toMatchObject({ multiple: true });
    expect(
      problemsOf({
        id: 'c',
        label: 'C',
        version: 1,
        parts: [text('name')],
        overrides: { name: { multiple: true } },
      }),
    ).toEqual(['override "name" sets multiple, but the field is not a reference']);
  });

  it('checks every field definition', () => {
    expect(problemsOf({ id: 'c', label: 'C', version: 1, parts: [text('Bad')] })).toEqual([
      'Bad: field ID must be camelCase',
    ]);
  });
});
