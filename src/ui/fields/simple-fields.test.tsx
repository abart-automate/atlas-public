// @vitest-environment jsdom
import { act, cleanup } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FieldDefinition } from '../../domain/index.ts';
import { base, fire, inputValue, show } from '../__fixtures__/field-test.tsx';
import { FieldView } from './field-view.tsx';
import { parseNumber } from './simple-fields.tsx';
import { COMMIT_PAUSE_MS } from './use-typed-text.ts';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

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

  it('starts an empty text field with its prefill and never stores the prefill alone', () => {
    const ip: FieldDefinition = {
      ...base,
      id: 'ipAddress',
      type: 'text',
      label: 'IP',
      format: 'ipv4',
    };
    const { container, onChange, rerender } = show(ip, { prefill: '192.168.1.' });
    expect(inputValue(container)).toBe('192.168.1.');
    fire(container, 'ion-input', 'ionInput', { value: '192.168.1.20' });
    fire(container, 'ion-input', 'ionBlur', {});
    expect(onChange).toHaveBeenLastCalledWith('192.168.1.20');

    const props = { field: ip, path: 'ipAddress', errors: [], warnings: [], onChange };
    rerender(<FieldView {...props} value="192.168.1.20" prefill="192.168.1." />);
    expect(inputValue(container)).toBe('192.168.1.20');
    fire(container, 'ion-input', 'ionInput', { value: '192.168.1.' });
    fire(container, 'ion-input', 'ionBlur', {});
    expect(onChange).toHaveBeenLastCalledWith(undefined);
    rerender(<FieldView {...props} value={undefined} prefill="192.168.1." />);
    expect(inputValue(container)).toBe('192.168.1.');
  });

  it('commits nothing for an untouched prefill, and only a clear for the prefill with spaces', () => {
    const { container, onChange } = show(text, { prefill: '10.0.' });
    fire(container, 'ion-input', 'ionBlur', {});
    fire(container, 'ion-input', 'ionInput', { value: '10.0. ' });
    fire(container, 'ion-input', 'ionBlur', {});
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenLastCalledWith(undefined);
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
