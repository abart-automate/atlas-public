import { describe, expect, it } from 'vitest';
import type { FieldDefinition, SimpleFieldDefinition } from '../fields/field-definition.ts';
import { defineClass, nest } from '../schema/define-class.ts';
import { validateRecord, type LinkedRecord } from './validate-record.ts';

const base = { required: false, hidden: false } as const;
const name: FieldDefinition = { ...base, id: 'name', type: 'text', label: 'Name' };
const kind: FieldDefinition = {
  ...base,
  id: 'kind',
  type: 'enum',
  label: 'Kind',
  options: [
    { value: 'io', label: 'IO' },
    { value: 'network', label: 'Network' },
  ],
};
const ref = (id: string, target: string, dependsOn?: string): FieldDefinition =>
  dependsOn === undefined
    ? { ...base, id, type: 'reference', label: id, target, multiple: true }
    : { ...base, id, type: 'reference', label: id, target, multiple: true, dependsOn };

const thing = defineClass({
  id: 'thing',
  label: 'Thing',
  version: 1,
  parts: [
    name,
    kind,
    {
      ...base,
      id: 'ioCount',
      type: 'number',
      label: 'IO count',
      when: { path: 'kind', values: ['io'] },
    },
    nest('rating', 'Rating', [{ ...base, id: 'volts', type: 'number', label: 'Volts', unit: 'V' }]),
    ref('area', 'area'),
    ref('panel', 'panel', 'area'),
    ref('parent', 'thing'),
  ],
});

/** A lookup over a fixed set of records. */
function lookupOf(records: Readonly<Record<string, LinkedRecord>>) {
  return (id: string): LinkedRecord | undefined => records[id];
}

describe('validateRecord: values', () => {
  it('accepts valid and missing values, with nothing to report', () => {
    const record = {
      id: 't1',
      data: { name: 'Pump 1', rating: { volts: { value: 480, unit: 'V' } } },
    };
    expect(validateRecord(thing, record)).toEqual({ errors: [], warnings: [] });
    expect(validateRecord(thing, { id: 't1', data: {} })).toEqual({ errors: [], warnings: [] });
  });

  it('reports each invalid value at its path', () => {
    const { errors } = validateRecord(thing, {
      id: 't1',
      data: { name: 5, kind: 'pump', rating: { volts: { value: 480, unit: 'A' } } },
    });
    expect(errors.map((issue) => issue.path)).toEqual(['name', 'kind', 'rating.volts']);
  });

  it('rejects data that is not an object, a group that is not one, and unknown keys', () => {
    expect(validateRecord(thing, { id: 't1', data: [] }).errors).toEqual([
      { path: '', message: 'Record data must be an object' },
    ]);
    expect(
      validateRecord(thing, { id: 't1', data: { colour: 'red', rating: 'high' } }).errors,
    ).toEqual([
      { path: 'colour', message: 'Unknown field' },
      { path: 'rating', message: 'Expected a group of values' },
    ]);
    expect(validateRecord(thing, { id: 't1', data: { rating: { amps: 3 } } }).errors).toEqual([
      { path: 'rating.amps', message: 'Unknown field' },
    ]);
  });

  it('checks a conditional field only while it applies, and keeps its value otherwise', () => {
    const bad = { ioCount: 'many' };
    expect(validateRecord(thing, { id: 't1', data: { kind: 'io', ...bad } }).errors).toHaveLength(
      1,
    );
    expect(validateRecord(thing, { id: 't1', data: { kind: 'network', ...bad } }).errors).toEqual(
      [],
    );
  });

  it('checks port parameters with the context it is given', () => {
    const device = defineClass({
      id: 'device',
      label: 'Device',
      version: 1,
      parts: [{ ...base, id: 'ports', type: 'ports', label: 'Ports' }],
    });
    const port = { id: 'p1', number: '1', networkId: 'n1', params: { ipAddress: true } };
    const context = {
      portParamsFor: (): SimpleFieldDefinition[] => [
        { ...base, id: 'ipAddress', type: 'text', label: 'IP address' },
      ],
    };
    expect(validateRecord(device, { id: 'd1', data: { ports: [port] } }).errors).toEqual([]);
    expect(
      validateRecord(device, { id: 'd1', data: { ports: [port] } }, context).errors.map(
        (issue) => issue.path,
      ),
    ).toEqual(['ports.0.params.ipAddress']);
  });
});

describe('validateRecord: links', () => {
  const records = {
    a1: { classId: 'area', data: {} },
    a2: { classId: 'area', data: {} },
    p1: { classId: 'panel', data: { area: ['a1'] } },
    p0: { classId: 'panel', data: {} },
    t2: { classId: 'thing', data: { parent: ['t3'] } },
    t3: { classId: 'thing', data: { parent: ['t1'] } },
    t4: { classId: 'thing', data: { parent: ['t4'] } },
  } satisfies Record<string, LinkedRecord>;
  const validate = (data: Record<string, unknown>) =>
    validateRecord(thing, { id: 't1', data }, { lookup: lookupOf(records) });

  it('checks links only for their shape without a lookup', () => {
    expect(validateRecord(thing, { id: 't1', data: { area: ['p1', 'zz'] } })).toEqual({
      errors: [],
      warnings: [],
    });
  });

  it('rejects a link to a record of another class and warns about a missing one', () => {
    expect(validate({ area: ['p1', 'zz', 'a1'] })).toEqual({
      errors: [{ path: 'area', message: 'Links to a panel, not a area' }],
      warnings: [{ path: 'area', message: 'Linked record zz was not found' }],
    });
  });

  it('warns about a link outside the chosen filter, when both sides are set', () => {
    expect(validate({ area: ['a2'], panel: ['p1'] }).warnings).toEqual([
      { path: 'panel', message: 'Not in the chosen area' },
    ]);
    expect(validate({ area: ['a2', 'a1'], panel: ['p1'] }).warnings).toEqual([]);
    expect(validate({ area: ['a2'], panel: ['p0'] }).warnings).toEqual([]);
    expect(validate({ panel: ['p1'] }).warnings).toEqual([]);
  });

  it('warns about a cycle back to the record, however long, but not one elsewhere', () => {
    const cycle = [{ path: 'parent', message: 'Links form a cycle back to this record' }];
    expect(validate({ parent: ['t1'] }).warnings).toEqual(cycle);
    expect(validate({ parent: ['t2'] }).warnings).toEqual(cycle);
    expect(validate({ parent: ['t4'] }).warnings).toEqual([]);
    expect(validate({ parent: ['t3', 't2'] }).errors).toEqual([]);
  });
});
