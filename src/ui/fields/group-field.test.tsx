// @vitest-environment jsdom
import { act, cleanup } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { FieldDefinition } from '../../domain/index.ts';
import { base, fire, inputValue, show, typeInto } from '../__fixtures__/field-test.tsx';
import type { FieldProps } from './field-props.ts';

afterEach(cleanup);

const voltage: FieldDefinition = { ...base, id: 'voltage', type: 'number', label: 'Voltage' };
const nema: FieldDefinition = {
  ...base,
  id: 'nemaRating',
  type: 'enum',
  label: 'NEMA',
  options: [{ value: '4x', label: '4X' }],
};
const inner: FieldDefinition = {
  ...base,
  id: 'motor',
  type: 'group',
  label: 'Largest motor',
  fields: [{ ...base, id: 'hp', type: 'number', label: 'HP' }],
};
const nameplate: FieldDefinition = {
  ...base,
  id: 'nameplate',
  type: 'group',
  label: 'Nameplate',
  required: true,
  fields: [voltage, nema, inner],
};

describe('group field', () => {
  it('shows its label with the required mark, its issues and each nested field', () => {
    const { container } = show(nameplate, {
      value: { voltage: { value: 480 }, motor: { hp: { value: 10 } } },
      errors: ['Group problem'],
    });
    expect(container.querySelector('ion-item-divider')?.textContent).toBe('Nameplate *');
    expect(container.textContent).toContain('Group problem');
    expect(container.textContent).toContain('Largest motor');
    expect(inputValue(container, 0)).toBe('480');
    expect(inputValue(container, 1)).toBe('10');
    expect(container.querySelectorAll('ion-select')).toHaveLength(1);
  });

  it('without the form, reports each change as the new group value, two levels deep', () => {
    const { container, onChange } = show(nameplate, { value: { voltage: { value: 480 } } });
    fire(container, 'ion-select', 'ionChange', { value: '4x' });
    expect(onChange).toHaveBeenLastCalledWith({ voltage: { value: 480 }, nemaRating: '4x' });
    typeInto(container, 1, '15');
    expect(onChange).toHaveBeenLastCalledWith({
      voltage: { value: 480 },
      nemaRating: '4x',
      motor: { hp: { value: 15 } },
    });
  });

  it('keeps both changes when two nested fields commit before a re-render', () => {
    const { container, onChange } = show(nameplate);
    act(() => {
      const select = container.querySelector('ion-select');
      select?.dispatchEvent(
        new CustomEvent('ionChange', { detail: { value: '4x' }, bubbles: true }),
      );
    });
    typeInto(container, 0, '240');
    expect(onChange).toHaveBeenLastCalledWith({ nemaRating: '4x', voltage: { value: 240 } });
  });

  it('clears itself when its last value is cleared', () => {
    const { container, onChange } = show(nameplate, { value: { voltage: { value: 480 } } });
    typeInto(container, 0, '');
    expect(onChange).toHaveBeenLastCalledWith(undefined);
  });

  it('takes nested props from the form, at each nested path', () => {
    const edits: [string, unknown][] = [];
    const nested = (field: FieldDefinition, path: string): FieldProps => ({
      field,
      path,
      value: path === 'nameplate.voltage' ? { value: 600 } : undefined,
      errors: path === 'nameplate.voltage' ? ['Too high'] : [],
      warnings: [],
      onChange: (value) => edits.push([path, value]),
      nested,
    });
    const { container, onChange } = show(nameplate, { nested });
    expect(inputValue(container, 0)).toBe('600');
    expect(container.textContent).toContain('Too high');
    typeInto(container, 1, '20');
    typeInto(container, 0, '480');
    expect(edits).toEqual([
      ['nameplate.motor.hp', { value: 20 }],
      ['nameplate.voltage', { value: 480 }],
    ]);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('shows only the fields whose condition the record meets', () => {
    const typed: FieldDefinition = {
      ...nameplate,
      fields: [voltage, { ...nema, when: { path: 'kind', values: ['enclosure'] } }],
    };
    expect(show(typed, { data: { kind: 'rack' } }).container.querySelector('ion-select')).toBe(
      null,
    );
    cleanup();
    expect(
      show(typed, { data: { kind: 'enclosure' } }).container.querySelector('ion-select'),
    ).not.toBe(null);
  });

  it('hides hidden nested fields and indents a nested group', () => {
    const { container } = show({ ...nameplate, fields: [{ ...voltage, hidden: true }, inner] });
    expect(container.querySelectorAll('ion-input')).toHaveLength(1);
    const groups = container.querySelectorAll('ion-item-group');
    expect((groups[0] as HTMLElement).style.paddingInlineStart).toBe('');
    expect((groups[1] as HTMLElement).style.paddingInlineStart).toBe('16px');
  });
});
