import { describe, expect, it, vi } from 'vitest';
import type { FieldDefinition } from '../../domain/index.ts';
import { formFieldProps, recordMessages } from './form-fields.ts';

const base = { required: false, hidden: false } as const;
const voltage: FieldDefinition = { ...base, id: 'voltage', type: 'number', label: 'Voltage' };
const nameplate: FieldDefinition = {
  ...base,
  id: 'nameplate',
  type: 'group',
  label: 'Nameplate',
  fields: [voltage],
};
const wiring: FieldDefinition = {
  ...base,
  id: 'wiring',
  type: 'table',
  label: 'Wiring',
  columns: [{ ...base, id: 'terminal', type: 'text', label: 'Terminal' }],
};

const issues = {
  errors: [
    { path: 'nameplate.voltage', message: 'Not a number' },
    { path: 'wiring.0.terminal', message: 'Too long' },
  ],
  warnings: [
    { path: '', message: 'Whole record' },
    { path: 'wiring', message: 'Few rows' },
  ],
};

function build() {
  const onChange = vi.fn();
  const props = formFieldProps({
    values: { nameplate: { voltage: 'x' }, wiring: [{ id: 'r1', terminal: 'T1' }] },
    issues,
    onChange,
    recordId: 'r',
    draft: false,
    defaultUnit: 'in',
  });
  return { props, onChange };
}

describe('formFieldProps', () => {
  it('gives a group its fields’ props at their own paths', () => {
    const { props, onChange } = build();
    const group = props(nameplate, 'nameplate');
    expect(group.innerIssues).toBeUndefined();
    const nested = group.nested?.(voltage, 'nameplate.voltage');
    expect(nested?.value).toBe('x');
    expect(nested?.errors).toEqual(['Not a number']);
    nested?.onChange(240);
    expect(onChange).toHaveBeenCalledWith('nameplate.voltage', 240);
  });

  it('gives a row field its own issues and the issues inside its rows', () => {
    const { props } = build();
    const table = props(wiring, 'wiring');
    expect(table.warnings).toEqual(['Few rows']);
    expect(table.errors).toEqual([]);
    expect(table.innerIssues?.errors).toEqual([issues.errors[1]]);
    expect(table.nested).toBeUndefined();
    expect(table).toMatchObject({ recordId: 'r', draft: false, defaultUnit: 'in' });
  });
});

describe('recordMessages', () => {
  it('picks the issues about the whole record', () => {
    expect(recordMessages(issues)).toEqual({ errors: [], warnings: ['Whole record'] });
  });
});
