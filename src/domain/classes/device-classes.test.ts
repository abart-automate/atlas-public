import { describe, expect, it } from 'vitest';
import { mediaMinimums, requiredPaths } from '../__fixtures__/class-inspection.ts';
import { isFieldComplete, valueSchemaOf } from '../fields/field-type-registry.ts';
import { applicableFields } from '../schema/conditions.ts';
import { findField } from '../schema/field-tree.ts';
import { cardClass, controllerClass, deviceClass } from './device-classes.ts';

describe('Device', () => {
  it('requires the data model defaults', () => {
    expect(requiredPaths(deviceClass)).toEqual([
      'area',
      'panel',
      'power',
      'name',
      'manufacturer',
      'partNumber',
    ]);
    expect(mediaMinimums(deviceClass)).toEqual({ partNumberPhoto: 1, deviceFront: 1 });
  });

  it('stores power and safety circuits as lists that may hold several', () => {
    for (const path of ['power', 'safetyCircuit']) {
      const field = findField(deviceClass.fields, path);
      expect(field).toMatchObject({ type: 'reference', multiple: true });
      expect(field && valueSchemaOf(field).safeParse(['a', 'b']).success).toBe(true);
    }
  });

  it('has optional ports, wiring and parameters, and hides firmware', () => {
    for (const path of ['ports', 'switchLinks', 'wiring', 'parameters']) {
      expect(findField(deviceClass.fields, path)?.required).toBe(false);
    }
    expect(findField(deviceClass.fields, 'firmware')?.hidden).toBe(true);
  });
});

describe('Controller', () => {
  it('requires the data model defaults, with at least one card', () => {
    expect(requiredPaths(controllerClass)).toEqual([
      'area',
      'panel',
      'name',
      'manufacturer',
      'partNumber',
      'cards',
    ]);
    expect(mediaMinimums(controllerClass)).toEqual({ deviceFront: 1 });
    expect(findField(controllerClass.fields, 'cards')).toMatchObject({ childClass: 'card' });
    const cards = findField(controllerClass.fields, 'cards');
    expect(cards && isFieldComplete(cards, [])).toBe(false);
    expect(cards && isFieldComplete(cards, ['card1'])).toBe(true);
  });

  it('hides firmware and drawing set, which belong to its cards', () => {
    expect(findField(controllerClass.fields, 'firmware')?.hidden).toBe(true);
    expect(findField(controllerClass.fields, 'drawingSet')?.hidden).toBe(true);
    expect(findField(controllerClass.fields, 'safetyCircuit')).toBeUndefined();
  });
});

describe('Card', () => {
  /** Required paths that apply to a card of `type`. */
  const requiredFor = (type?: string) =>
    requiredPaths({
      fields: applicableFields(cardClass.fields, type === undefined ? {} : { type }),
    });

  it('requires the data model defaults for every card type', () => {
    expect(requiredFor()).toEqual(['type', 'name', 'manufacturer', 'partNumber', 'firmware']);
    expect(mediaMinimums(cardClass)).toEqual({ cardFront: 1 });
  });

  it('requires a port on controller and network cards', () => {
    expect(requiredFor('controller')).toContain('ports');
    expect(requiredFor('network')).toContain('ports');
    expect(requiredFor('network')).not.toContain('ioType');
  });

  it('requires an IO type, and has wiring, on IO cards only', () => {
    expect(requiredFor('io')).toContain('ioType');
    expect(requiredFor('io')).not.toContain('ports');
    const fieldsFor = (type: string) =>
      applicableFields(cardClass.fields, { type }).map((field) => field.id);
    expect(fieldsFor('io')).toContain('wiring');
    expect(fieldsFor('controller')).not.toContain('wiring');
    expect(fieldsFor('controller')).toContain('switchLinks');
  });

  it('keeps only the name from identity and hides the drawing set', () => {
    expect(findField(cardClass.fields, 'description')).toBeUndefined();
    expect(findField(cardClass.fields, 'drawingSet')?.hidden).toBe(true);
  });
});
