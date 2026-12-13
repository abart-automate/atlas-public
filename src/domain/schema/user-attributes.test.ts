import { describe, expect, it } from 'vitest';
import { deviceClass } from '../classes/device-classes.ts';
import { recordCompletion } from '../completion/completion.ts';
import { exportField } from '../fields/field-type-registry.ts';
import { validateRecord } from '../validation/validate-record.ts';
import { defineClass } from './define-class.ts';
import { findField } from './field-tree.ts';
import { effectiveDefinition } from './requirement-overrides.ts';
import {
  recordValues,
  splitRecordValues,
  USER_DATA,
  userAttributesSchema,
  withUserAttributes,
  type UserAttribute,
} from './user-attributes.ts';

const assetTag: UserAttribute = { id: 'assetTag', type: 'text', label: 'Asset tag' };
const loops: UserAttribute = {
  id: 'loops',
  type: 'table',
  label: 'Loops',
  columns: [
    { id: 'tag', type: 'text', label: 'Tag' },
    { id: 'span', type: 'number', label: 'Span', unit: 'mA' },
  ],
};
const attributes = {
  device: [assetTag, loops, { id: 'oldCode', type: 'text', label: 'Old code', retired: true }],
  panel: [{ id: 'colour', type: 'text', label: 'Colour' }],
};
const { definition: device } = withUserAttributes(deviceClass, attributes);

describe('withUserAttributes', () => {
  it("adds the class's attributes as a Custom fields group and section", () => {
    expect(device.fields.at(-1)).toMatchObject({
      id: USER_DATA,
      type: 'group',
      required: false,
      hidden: false,
    });
    expect(device.sections.at(-1)).toEqual({
      id: 'userData',
      label: 'Custom fields',
      fieldIds: ['userData'],
    });
    expect(findField(device.fields, 'userData.assetTag')).toMatchObject({ required: false });
    expect(findField(device.fields, 'userData.oldCode')).toMatchObject({ hidden: true });
    expect(findField(device.fields, 'userData.colour')).toBeUndefined();
    expect(userAttributesSchema.safeParse(attributes).success).toBe(true);
  });

  it('leaves a class without attributes unchanged', () => {
    expect(withUserAttributes(deviceClass, { panel: [assetTag] })).toEqual({
      definition: deviceClass,
      problems: [],
    });
  });

  it('reports and leaves out attributes it cannot add, including dates and links', () => {
    const { definition, problems } = withUserAttributes(deviceClass, {
      device: [
        assetTag,
        { id: 'installed', type: 'date', label: 'Installed' },
        { id: 'feeds', type: 'reference', label: 'Feeds', target: 'device', multiple: false },
        { id: 'Bad Id', type: 'text', label: 'Bad' },
        { id: 'size', type: 'enum', label: 'Size', options: [] },
        {
          id: 'pick',
          type: 'enum',
          label: 'Pick',
          options: [
            { value: 'a', label: 'A' },
            { value: 'a', label: 'A' },
          ],
        },
        { ...assetTag, label: 'Again' },
      ],
    });
    expect(problems).toEqual([
      'device.userData: attribute 2 is not a valid attribute',
      'device.userData: attribute 3 is not a valid attribute',
      'device.userData.Bad Id: field ID must be camelCase',
      'device.userData: attribute 5 is not a valid attribute',
      'device.userData.pick: duplicate option "a"',
      'device.userData.assetTag: duplicate attribute',
    ]);
    expect(findField(definition.fields, USER_DATA)).toMatchObject({ fields: [assetTag] });
  });

  it('reserves the userData field ID in class definitions', () => {
    expect(() =>
      defineClass({
        id: 'x',
        label: 'X',
        version: 1,
        parts: [{ id: 'userData', type: 'text', label: 'U', required: false, hidden: false }],
      }),
    ).toThrow('field ID "userData" is reserved for user attributes');
  });

  it('reserves the deleted field ID for the tombstone', () => {
    expect(() =>
      defineClass({
        id: 'x',
        label: 'X',
        version: 1,
        parts: [{ id: 'deleted', type: 'boolean', label: 'D', required: false, hidden: false }],
      }),
    ).toThrow('field ID "deleted" is reserved for the tombstone');
  });
});

describe('user attribute values', () => {
  const record = (userData: Record<string, unknown>) => ({
    id: 'd1',
    data: recordValues({ data: { name: 'Pump' }, userData }),
  });

  it('sit under userData only when there are some', () => {
    expect(recordValues({ data: { name: 'Pump' }, userData: {} })).toEqual({ name: 'Pump' });
    expect(record({ assetTag: 'A-1' }).data).toEqual({
      name: 'Pump',
      userData: { assetTag: 'A-1' },
    });
  });

  it('split back into core and user values', () => {
    expect(splitRecordValues({ name: 'Pump', userData: { assetTag: 'A-1' } })).toEqual({
      data: { name: 'Pump' },
      userData: { assetTag: 'A-1' },
    });
    expect(splitRecordValues({ name: 'Pump', userData: 'bad' })).toEqual({
      data: { name: 'Pump' },
      userData: {},
    });
  });

  it('validate through the field-type registry, retired ones included', () => {
    expect(validateRecord(device, record({ assetTag: 'A-1', oldCode: 'x' })).errors).toEqual([]);
    expect(
      validateRecord(device, record({ assetTag: 3, gone: 1 })).errors.map((issue) => issue.path),
    ).toEqual(['userData.gone', 'userData.assetTag']);
  });

  it('count toward completion once marked required through the overrides', () => {
    const { definition, problems } = effectiveDefinition(device, {
      'device.userData.assetTag': { required: true },
      'device.userData.loops': { required: true, minCount: 2 },
    });
    expect(problems).toEqual([]);
    const custom = (userData: Record<string, unknown>) =>
      recordCompletion(definition, record(userData).data).sections.at(-1);
    expect(custom({})).toMatchObject({ id: 'userData', done: 0, total: 2 });
    expect(custom({ assetTag: 'A-1', loops: [{ id: 'r1', tag: 'FT-1' }] })).toMatchObject({
      done: 1,
      total: 2,
    });
  });

  it('export as prefixed columns', () => {
    const group = findField(device.fields, USER_DATA);
    expect(group && exportField(USER_DATA, group, { assetTag: 'A-1' })).toEqual({
      'userData.assetTag': 'A-1',
      'userData.loops': null,
      'userData.oldCode': null,
    });
  });
});
