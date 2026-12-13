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

  it('names the axes still missing, and refuses text and negatives', () => {
    expect(readMeasure(DIMENSION_AXES, { h: '72' })).toEqual({
      ok: false,
      problems: ['Not saved until Width is entered'],
    });
    expect(readMeasure(CLEARANCE_AXES, { top: '6', left: '4' })).toEqual({
      ok: false,
      problems: ['Not saved until Bottom, Right, Front and Back are entered'],
    });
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

  it('keeps a partial entry on screen with a note, then commits the whole value', () => {
    const { container, onChange } = show(size);
    typeInto(container, 0, '72');
    expect(onChange).not.toHaveBeenCalled();
    expect(container.textContent).toContain('Not saved until Width is entered');
    expect(inputValue(container, 0)).toBe('72');
    typeInto(container, 1, '36');
    expect(onChange).toHaveBeenLastCalledWith({ h: 72, w: 36 });
    expect(container.textContent).not.toContain('Not saved');
    typeInto(container, 2, '12');
    expect(onChange).toHaveBeenLastCalledWith({ h: 72, w: 36, d: 12 });
  });

  it('clears the field when every axis is emptied', () => {
    const { container, onChange } = show(size, { value: { h: 1, w: 2 } });
    typeInto(container, 0, '');
    expect(onChange).not.toHaveBeenCalled();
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

  it('needs all six clearance sides before it stores them', () => {
    const { container, onChange } = show(clearance);
    expect(container.querySelectorAll('ion-input')).toHaveLength(6);
    ['6', '6', '4', '4', '36'].forEach((text, index) => {
      typeInto(container, index, text);
    });
    expect(onChange).not.toHaveBeenCalled();
    expect(container.textContent).toContain('Not saved until Back is entered');
    typeInto(container, 5, '0');
    expect(onChange).toHaveBeenLastCalledWith({
      top: 6,
      bottom: 6,
      left: 4,
      right: 4,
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
