import { describe, expect, it } from 'vitest';
import { deviceClass } from '../classes/device-classes.ts';
import { findField } from './field-tree.ts';
import { effectiveClass } from './effective-class.ts';

const assetTag = { id: 'assetTag', type: 'text', label: 'Asset tag' };

describe('effectiveClass', () => {
  it('adds user attributes, then applies overrides, which may target them', () => {
    const { definition, problems } = effectiveClass(
      deviceClass,
      { device: [assetTag] },
      { 'device.userData.assetTag': { required: true }, 'device.notes': { required: true } },
    );
    expect(problems).toEqual([]);
    expect(findField(definition.fields, 'userData.assetTag')?.required).toBe(true);
    expect(findField(definition.fields, 'notes')?.required).toBe(true);
  });

  it('reports problems from both steps and applies the rest', () => {
    const { definition, problems } = effectiveClass(
      deviceClass,
      { device: [{ id: 'bad' }] },
      { 'device.nothing': { required: true } },
    );
    expect(problems).toEqual([
      'device.userData: attribute 1 is not a valid attribute',
      'device.nothing: no such field',
    ]);
    expect(definition.fields).toEqual(deviceClass.fields);
  });
});
