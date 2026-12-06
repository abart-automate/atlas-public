import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { defineNetworkClass, networkClass } from '../classes/site-classes.ts';
import { createProtocolRegistry } from '../protocols/protocol-registry.ts';
import { V1_PROTOCOLS } from '../protocols/protocols.ts';
import { applyFieldChange, sameValue, withValueAt } from './field-change.ts';

describe('sameValue', () => {
  it('compares plain data deeply, ignoring key order', () => {
    expect(sameValue({ a: [1, { b: 'x' }], c: true }, { c: true, a: [1, { b: 'x' }] })).toBe(true);
    expect(sameValue({ a: 1 }, { a: 1, b: undefined })).toBe(false);
    expect(sameValue({ a: 1, b: undefined }, { a: 1, c: undefined })).toBe(false);
    expect(sameValue([1, 2], [1, 2, 3])).toBe(false);
    expect(sameValue([1], { 0: 1 })).toBe(false);
    expect(sameValue(Number.NaN, Number.NaN)).toBe(true);
    expect(sameValue('1', 1)).toBe(false);
  });

  it('is reflexive on any JSON value', () => {
    fc.assert(fc.property(fc.jsonValue(), (value) => sameValue(value, structuredClone(value))));
  });
});

describe('withValueAt', () => {
  it('sets a nested value, copying only the objects on the way', () => {
    const values = { input: { voltage: { value: 480 } }, other: { kept: true } };
    const next = withValueAt(values, 'input.phase', 'three');
    expect(next).toEqual({
      input: { voltage: { value: 480 }, phase: 'three' },
      other: { kept: true },
    });
    expect(next.other).toBe(values.other);
    expect(values.input).toEqual({ voltage: { value: 480 } });
  });

  it('removes a key for undefined, and makes missing or non-object steps objects', () => {
    expect(withValueAt({ a: 1, b: 2 }, 'a', undefined)).toEqual({ b: 2 });
    expect(withValueAt({ a: 'text' }, 'a.b', 1)).toEqual({ a: { b: 1 } });
    expect(withValueAt({}, 'a.b', 1)).toEqual({ a: { b: 1 } });
  });
});

describe('applyFieldChange', () => {
  const fields = networkClass.fields;

  it('changes one path and reports it', () => {
    expect(applyFieldChange(fields, { name: 'A' }, 'name', 'B')).toEqual({
      values: { name: 'B' },
      changes: [{ path: 'name', before: 'A', after: 'B' }],
    });
  });

  it('changes nothing when the value is the same', () => {
    const values = { name: 'A' };
    expect(applyFieldChange(fields, values, 'name', 'A')).toEqual({ values, changes: [] });
  });

  it('fills a conditional group from its defaults when the change makes it apply', () => {
    const result = applyFieldChange(fields, {}, 'protocol', 'ethernet');
    expect(result.values).toEqual({
      protocol: 'ethernet',
      protocolConfig: { ethernet: { vlanId: { value: 1 } } },
    });
    expect(result.changes).toEqual([
      { path: 'protocol', before: undefined, after: 'ethernet' },
      { path: 'protocolConfig.ethernet', before: undefined, after: { vlanId: { value: 1 } } },
    ]);
  });

  it('leaves alone a field that already applied, holds a value, or has no defaults', () => {
    const ethernet = {
      protocol: 'ethernet',
      protocolConfig: { ethernet: { vlanId: { value: 9 } } },
    };
    expect(applyFieldChange(fields, ethernet, 'name', 'X').changes).toHaveLength(1);
    const back = applyFieldChange(
      fields,
      { ...ethernet, protocol: 'serial' },
      'protocol',
      'ethernet',
    );
    expect(back.changes).toHaveLength(1);
    expect(back.values['protocolConfig']).toEqual({ ethernet: { vlanId: { value: 9 } } });
    expect(applyFieldChange(fields, {}, 'protocol', 'serial').changes).toHaveLength(1);
  });

  it('works for any protocol registry, as protocols are data', () => {
    const custom = defineNetworkClass(
      createProtocolRegistry([
        ...V1_PROTOCOLS,
        {
          id: 'canOpen',
          label: 'CANopen',
          networkFields: [
            {
              id: 'baud',
              type: 'number',
              label: 'Baud',
              default: 250,
              required: true,
              hidden: false,
            },
          ],
          portFields: [],
        },
      ]),
    );
    expect(applyFieldChange(custom.fields, {}, 'protocol', 'canOpen').values).toEqual({
      protocol: 'canOpen',
      protocolConfig: { canOpen: { baud: { value: 250 } } },
    });
  });
});
