// @vitest-environment jsdom
import { act, cleanup } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FieldDefinition } from '../../domain/index.ts';
import { base, inputValue, show, typeInto } from '../__fixtures__/field-test.tsx';
import { FieldView } from './field-view.tsx';
import { CLEARANCE_AXES, DIMENSION_AXES, readMeasure } from './measure-fields.tsx';
import { COMMIT_PAUSE_MS } from './use-typed-text.ts';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const size: FieldDefinition = { ...base, id: 'size', type: 'dimensions', label: 'Size' };
const clearance: FieldDefinition = { ...base, id: 'clearance', type: 'clearance', label: 'Clear' };

describe('readMeasure', () => {
  it('clears when every axis is blank', () => {
    expect(readMeasure(DIMENSION_AXES, { h: ' ', w: '', d: '' })).toEqual({
      ok: true,
      value: undefined,
    });
    expect(readMeasure(DIMENSION_AXES, {})).toEqual({ ok: true, value: undefined });
  });

  it('gives a value once every axis that is not optional is entered', () => {
    expect(readMeasure(DIMENSION_AXES, { h: '72', w: '36', d: '' })).toEqual({
      ok: true,
      value: { h: 72, w: 36 },
    });
    expect(readMeasure(DIMENSION_AXES, { h: '72', w: '36', d: '12,5' })).toEqual({
      ok: true,
      value: { h: 72, w: 36, d: 12.5 },
    });
  });

  it('saves required axes left blank as 0 once any axis is entered', () => {
    expect(readMeasure(DIMENSION_AXES, { h: '72' })).toEqual({ ok: true, value: { h: 72, w: 0 } });
    expect(readMeasure(DIMENSION_AXES, { d: '12' })).toEqual({
      ok: true,
      value: { h: 0, w: 0, d: 12 },
    });
    expect(readMeasure(CLEARANCE_AXES, { top: '6', left: '4' })).toEqual({
      ok: true,
      value: { top: 6, bottom: 0, left: 4, right: 0, front: 0, back: 0 },
    });
  });

  it('refuses text and negatives', () => {
    expect(readMeasure(DIMENSION_AXES, { h: 'tall', w: '-1', d: '' })).toEqual({
      ok: false,
      problems: ['Height: not a number', 'Width: cannot be below 0'],
    });
  });

  it('lists clearance sides in the domain order', () => {
    expect(CLEARANCE_AXES.map((axis) => axis.label)).toEqual([
      'Top',
      'Bottom',
      'Left',
      'Right',
      'Front',
      'Back',
    ]);
  });
});

describe('dimensions and clearance fields', () => {
  it('shows the stored axes with the length unit and the required mark', () => {
    const { container } = show(
      { ...size, required: true },
      { value: { h: 72, w: 36 }, defaultUnit: 'in' },
    );
    expect(container.textContent).toContain('Size *');
    expect(container.querySelectorAll('ion-input')).toHaveLength(3);
    expect([0, 1, 2].map((index) => inputValue(container, index))).toEqual(['72', '36', '']);
    expect(container.textContent).toContain('in');
  });

  it('saves as soon as one axis is entered, with blank required axes as 0', () => {
    const { container, onChange } = show(size);
    const placeholders = [...container.querySelectorAll('ion-input')].map(
      (input) => (input as unknown as { placeholder?: string }).placeholder,
    );
    expect(placeholders).toEqual(['0', '0', undefined]);
    typeInto(container, 0, '72');
    expect(onChange).toHaveBeenLastCalledWith({ h: 72, w: 0 });
    typeInto(container, 1, '36');
    expect(onChange).toHaveBeenLastCalledWith({ h: 72, w: 36 });
    typeInto(container, 2, '12');
    expect(onChange).toHaveBeenLastCalledWith({ h: 72, w: 36, d: 12 });
  });

  it('does not save text that is not a number, and says why', () => {
    const { container, onChange } = show(size);
    typeInto(container, 0, '7x');
    expect(onChange).not.toHaveBeenCalled();
    expect(container.textContent).toContain('Height: not a number');
  });

  it('clears the field when every axis is emptied', () => {
    const { container, onChange } = show(size, { value: { h: 1, w: 2 } });
    typeInto(container, 0, '');
    expect(onChange).toHaveBeenLastCalledWith({ h: 0, w: 2 });
    typeInto(container, 1, '');
    expect(onChange).toHaveBeenLastCalledWith(undefined);
  });

  it('commits after a pause in typing', () => {
    vi.useFakeTimers();
    const { container, onChange } = show(size, { value: { h: 1, w: 2 } });
    const input = container.querySelectorAll('ion-input')[1];
    act(() => {
      input?.dispatchEvent(new CustomEvent('ionInput', { detail: { value: '3' }, bubbles: true }));
      vi.advanceTimersByTime(COMMIT_PAUSE_MS);
    });
    expect(onChange).toHaveBeenCalledWith({ h: 1, w: 3 });
  });

  it('saves clearance from the first side entered, the others as 0', () => {
    const { container, onChange } = show(clearance);
    expect(container.querySelectorAll('ion-input')).toHaveLength(6);
    typeInto(container, 4, '36');
    expect(onChange).toHaveBeenLastCalledWith({
      top: 0,
      bottom: 0,
      left: 0,
      right: 0,
      front: 36,
      back: 0,
    });
  });

  it('shows a value changed elsewhere, and the issues from validation', () => {
    const onChange = vi.fn();
    const props = { field: size, path: 'size', warnings: [], onChange };
    const { container, rerender } = show(size, { value: { h: 1, w: 2 } });
    rerender(<FieldView {...props} value={{ h: 5, w: 6, d: 7 }} errors={['Bad size']} />);
    expect([0, 1, 2].map((index) => inputValue(container, index))).toEqual(['5', '6', '7']);
    expect(container.textContent).toContain('Bad size');
  });
});
