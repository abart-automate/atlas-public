import { describe, expect, it } from 'vitest';
import type { FieldDefinition } from '../fields/field-definition.ts';
import { defineClass, nest } from './define-class.ts';
import { findField } from './field-tree.ts';
import {
  effectiveDefinition,
  overrideKey,
  withOverride,
  withoutOverride,
} from './requirement-overrides.ts';

const base = { required: false, hidden: false } as const;
const panel = defineClass({
  id: 'panel',
  label: 'Panel',
  version: 1,
  parts: [
    { ...base, id: 'name', type: 'text', label: 'Name', required: true },
    nest('nameplate', 'Nameplate', [
      { ...base, id: 'voltage', type: 'number', label: 'Voltage', unit: 'V' },
    ]),
    { ...base, id: 'ports', type: 'ports', label: 'Ports', maxCount: 2 },
    { ...base, id: 'media', type: 'mediaSlot', label: 'Media', accepts: ['image'] },
  ],
});

const fieldOf = (definition: typeof panel, path: string): FieldDefinition | undefined =>
  findField(definition.fields, path);

describe('effectiveDefinition', () => {
  it('is the class default with no overrides', () => {
    expect(effectiveDefinition(panel, {})).toEqual({ definition: panel, problems: [] });
  });

  it('applies overrides at any depth, and ignores other classes', () => {
    const { definition, problems } = effectiveDefinition(panel, {
      'panel.name': { required: false },
      'panel.nameplate.voltage': { required: true },
      'panel.media': { required: true, minCount: 3 },
      'device.name': { required: false },
      'panelboard.name': { required: false },
    });
    expect(problems).toEqual([]);
    expect(fieldOf(definition, 'name')?.required).toBe(false);
    expect(fieldOf(definition, 'nameplate.voltage')?.required).toBe(true);
    expect(fieldOf(definition, 'media')).toMatchObject({ required: true, minCount: 3 });
    expect(fieldOf(panel, 'nameplate.voltage')?.required).toBe(false);
  });

  it('reports overrides it cannot apply, and applies the rest', () => {
    const { definition, problems } = effectiveDefinition(panel, {
      'panel.colour': { required: true },
      'panel.name': { required: 'yes' },
      'panel.media': { minCount: -1 },
      'panel.nameplate.voltage': { label: 'Sneaky' },
      'panel.nameplate': { required: true, minCount: 1 },
      [overrideKey('panel', 'ports')]: { required: true, minCount: 3 },
    });
    expect(problems).toEqual([
      'panel.colour: no such field',
      'panel.name: not a valid override',
      'panel.media: not a valid override',
      'panel.nameplate.voltage: not a valid override',
      'panel.ports: maxCount must be a whole number, at least minCount and 1',
    ]);
    expect(fieldOf(definition, 'name')?.required).toBe(true);
    expect(fieldOf(definition, 'ports')).toMatchObject({ required: false });
    expect(fieldOf(definition, 'nameplate')?.required).toBe(true);
  });
});

describe('override settings', () => {
  it('are set by key and reset to default by deleting the key', () => {
    const set = withOverride({ 'area.name': { required: false } }, 'panel', 'name', {
      required: false,
    });
    expect(set).toEqual({ 'area.name': { required: false }, 'panel.name': { required: false } });
    const reset = withoutOverride(set, 'panel', 'name');
    expect(reset).toEqual({ 'area.name': { required: false } });
    expect(effectiveDefinition(panel, reset).definition).toEqual(panel);
  });
});
