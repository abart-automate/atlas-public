// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FieldDefinition } from '../../domain/index.ts';
import type { FieldProps } from './field-props.ts';
import { FieldView } from './field-view.tsx';
import { parseNumber } from './simple-fields.tsx';
import { COMMIT_PAUSE_MS } from './use-typed-text.ts';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const base = { required: false, hidden: false } as const;

/** Renders one field and returns its container and the change spy. */
function show(field: FieldDefinition, props: Partial<FieldProps> = {}) {
  const onChange = vi.fn();
  const view = render(
    <FieldView
      field={field}
      path={field.id}
      value={undefined}
      errors={[]}
      warnings={[]}
      onChange={onChange}
      {...props}
    />,
  );
  return { ...view, onChange };
}

/** Fires an Ionic event on the first element matching `selector`. */
function fire(container: HTMLElement, selector: string, name: string, detail: unknown) {
  const element = container.querySelector(selector);
  if (element === null) throw new Error(`no ${selector}`);
  act(() => {
    element.dispatchEvent(new CustomEvent(name, { detail, bubbles: true }));
  });
}

describe('parseNumber', () => {
  it('reads numbers, blank and a decimal comma, and refuses other text', () => {
    expect(parseNumber(' 12.5 ')).toBe(12.5);
    expect(parseNumber('-3')).toBe(-3);
    expect(parseNumber('.5')).toBe(0.5);
    expect(parseNumber('2,5')).toBe(2.5);
    expect(parseNumber('1e3')).toBe(1000);
    expect(parseNumber('  ')).toBeUndefined();
    expect(parseNumber('12a')).toBeNull();
    expect(parseNumber('-')).toBeNull();
  });
});

describe('FieldView', () => {
  const text: FieldDefinition = { ...base, id: 'tag', type: 'text', label: 'Tag', required: true };

  it('marks a required field and shows errors and warnings under it', () => {
    const { container } = show(text, { errors: ['Required'], warnings: ['Looks odd'] });
    expect((container.querySelector('ion-input') as unknown as { label: string }).label).toBe(
      'Tag *',
    );
    expect(container.textContent).toContain('Required');
    expect(container.textContent).toContain('Looks odd');
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('Required');
  });

  it('commits text on blur, not on each keystroke, and blank clears it', () => {
    const { container, onChange } = show(text);
    fire(container, 'ion-input', 'ionInput', { value: 'MCC-1' });
    expect(onChange).not.toHaveBeenCalled();
    fire(container, 'ion-input', 'ionBlur', {});
    expect(onChange).toHaveBeenLastCalledWith('MCC-1');
    fire(container, 'ion-input', 'ionInput', { value: '  ' });
    fire(container, 'ion-input', 'ionBlur', {});
    expect(onChange).toHaveBeenLastCalledWith(undefined);
  });

  it('commits text after a pause in typing', () => {
    vi.useFakeTimers();
    const { container, onChange } = show({
      ...base,
      id: 'notes',
      type: 'longText',
      label: 'Notes',
    });
    fire(container, 'ion-textarea', 'ionInput', { value: 'line one' });
    act(() => {
      vi.advanceTimersByTime(COMMIT_PAUSE_MS - 1);
    });
    expect(onChange).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(onChange).toHaveBeenCalledWith('line one');
  });

  it('commits pending text when the field goes away', () => {
    const { container, onChange, unmount } = show(text);
    fire(container, 'ion-input', 'ionInput', { value: 'PNL' });
    unmount();
    expect(onChange).toHaveBeenCalledWith('PNL');
  });

  it('shows a stored value that changed elsewhere', () => {
    const { container, rerender } = show(text, { value: 'A' });
    const props = { field: text, path: 'tag', errors: [], warnings: [], onChange: vi.fn() };
    rerender(<FieldView {...props} value="B" />);
    expect((container.querySelector('ion-input') as unknown as { value: string }).value).toBe('B');
  });

  it('stores a number as { value } with its unit shown, and refuses text that is not one', () => {
    const volts: FieldDefinition = {
      ...base,
      id: 'v',
      type: 'number',
      label: 'Voltage',
      unit: 'V',
    };
    const { container, onChange } = show(volts, { value: { value: 480 } });
    expect(container.textContent).toContain('V');
    expect((container.querySelector('ion-input') as unknown as { value: string }).value).toBe(
      '480',
    );
    fire(container, 'ion-input', 'ionInput', { value: '24' });
    fire(container, 'ion-input', 'ionBlur', {});
    expect(onChange).toHaveBeenLastCalledWith({ value: 24 });
    fire(container, 'ion-input', 'ionInput', { value: '2x' });
    fire(container, 'ion-input', 'ionBlur', {});
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain('Not a number');
    fire(container, 'ion-input', 'ionInput', { value: '' });
    fire(container, 'ion-input', 'ionBlur', {});
    expect(onChange).toHaveBeenLastCalledWith(undefined);
    expect(container.textContent).not.toContain('Not a number');
  });

  it('shows the default unit on a number field without its own', () => {
    const { container } = show(
      { ...base, id: 'h', type: 'number', label: 'Height' },
      { defaultUnit: 'in' },
    );
    expect(container.textContent).toContain('in');
  });

  it('commits a pick at once, and None clears it', () => {
    const field: FieldDefinition = {
      ...base,
      id: 'phase',
      type: 'enum',
      label: 'Phase',
      options: [
        { value: 'single', label: 'Single' },
        { value: 'three', label: 'Three' },
      ],
    };
    const { container, onChange } = show(field);
    expect(container.querySelectorAll('ion-select-option')).toHaveLength(3);
    fire(container, 'ion-select', 'ionChange', { value: 'three' });
    expect(onChange).toHaveBeenLastCalledWith('three');
    fire(container, 'ion-select', 'ionChange', { value: '' });
    expect(onChange).toHaveBeenLastCalledWith(undefined);
  });

  it('commits a toggle at once', () => {
    const { container, onChange } = show({ ...base, id: 'spare', type: 'boolean', label: 'Spare' });
    fire(container, 'ion-toggle', 'ionChange', { checked: true });
    expect(onChange).toHaveBeenLastCalledWith(true);
  });

  it('shows a derived value read-only, with a dash when empty', () => {
    const field: FieldDefinition = { ...base, id: 'full', type: 'derived', label: 'Full tag' };
    expect(show(field, { derived: 'MCC-1-A' }).container.textContent).toContain('MCC-1-A');
    cleanup();
    expect(show(field).container.textContent).toContain('—');
  });

  it('renders nothing for a hidden field', () => {
    expect(show({ ...text, hidden: true }).container.textContent).toBe('');
  });
});
