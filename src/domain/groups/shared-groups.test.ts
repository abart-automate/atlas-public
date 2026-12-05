import { describe, expect, it } from 'vitest';
import { definitionProblems } from '../fields/check-definition.ts';
import type { FieldDefinition } from '../fields/field-definition.ts';
import { defineClass, include, nest, type SharedGroup } from '../schema/define-class.ts';
import { walkFields } from '../schema/field-tree.ts';
import {
  electricalRating,
  identity,
  mediaSet,
  physicalSizing,
  placement,
  SHARED_GROUPS,
  wiring,
} from './shared-groups.ts';

const ids = (group: SharedGroup) => group.fields.map((field) => field.id);
const ALL = [
  ...SHARED_GROUPS,
  physicalSizing(),
  physicalSizing({ backpanel: true }),
  mediaSet(['a', 'b']),
];

describe('shared groups', () => {
  it.each(ALL.map((group) => [group.id, group] as const))('%s is sound', (_id, group) => {
    expect(Number.isInteger(group.version) && group.version >= 1).toBe(true);
    expect(new Set(ids(group)).size).toBe(group.fields.length);
    expect(group.fields.flatMap((field) => definitionProblems(field))).toEqual([]);
    expect(() =>
      defineClass({ id: 'c', label: 'C', version: 1, parts: [include(group)] }),
    ).not.toThrow();
  });

  it('have distinct IDs', () => {
    const groupIds = SHARED_GROUPS.map((group) => group.id);
    expect(new Set(groupIds).size).toBe(groupIds.length);
  });

  it('match the field IDs in the data model', () => {
    expect(ids(identity)).toEqual(['name', 'description', 'notes']);
    expect(ids(placement)).toEqual(['area', 'panel', 'safetyCircuit', 'power']);
    expect(ids(electricalRating)).toEqual(['voltage', 'phase', 'amperage', 'circuitProtection']);
  });

  it('require only the name by default', () => {
    const required: string[] = [];
    for (const group of ALL) {
      walkFields(group.fields, (path, field) => {
        if (field.required) required.push(`${group.id}.${path}`);
      });
    }
    expect(required).toEqual(['identity.name']);
  });

  it('filter panel, safety circuit and power by area', () => {
    for (const field of placement.fields.slice(1))
      expect(field).toMatchObject({ dependsOn: 'area' });
  });

  it('add the back panel only when asked', () => {
    expect(ids(physicalSizing())).toEqual(['size', 'clearance']);
    expect(ids(physicalSizing({ backpanel: true }))).toEqual(['size', 'clearance', 'backpanel']);
  });

  it('give every media set its named slots plus other media, accepting all kinds', () => {
    const media = mediaSet(['doorsClosed', 'partNumber']);
    expect(media.fields.map((field) => [field.id, field.label])).toEqual([
      ['doorsClosed', 'Doors closed'],
      ['partNumber', 'Part number'],
      ['otherMedia', 'Other media'],
    ]);
    for (const field of media.fields)
      expect(field).toMatchObject({ accepts: ['image', 'video', 'audio'] });
    expect(ids(mediaSet([]))).toEqual(['otherMedia']);
  });

  it('can be used twice in one class under different groups', () => {
    const power = defineClass({
      id: 'power',
      label: 'Power',
      version: 1,
      parts: [
        nest('input', 'Input', [include(electricalRating), include(wiring)]),
        nest('output', 'Output', [include(electricalRating), include(wiring)]),
      ],
    });
    const paths: string[] = [];
    walkFields(power.fields, (path) => paths.push(path));
    expect(paths).toContain('input.wiring');
    expect(paths).toContain('output.voltage');
  });

  it('mark what is proposed rather than settled', () => {
    const proposed: FieldDefinition[] = [];
    for (const group of ALL)
      walkFields(group.fields, (_path, field) => field.proposed && proposed.push(field));
    expect(proposed.map((field) => field.id).sort()).toEqual([
      'circuitProtection',
      'phase',
      'switchLinks',
      'vlanList',
    ]);
  });
});
