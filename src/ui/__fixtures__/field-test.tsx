/**
 * Test helpers for field renderers: render one field through the registry, and fire the Ionic
 * events its inputs listen for.
 *
 * @packageDocumentation
 */
import { act, render } from '@testing-library/react';
import { useState } from 'react';
import { vi } from 'vitest';
import type { FieldDefinition } from '../../domain/index.ts';
import type { FieldProps } from '../fields/field-props.ts';
import { FieldView } from '../fields/field-view.tsx';

/** What every test field definition starts from. */
export const base = { required: false, hidden: false } as const;

/** Renders one field and returns its container and the change spy. */
export function show(field: FieldDefinition, props: Partial<FieldProps> = {}) {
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

/** Fires an Ionic event on `target`, or on the first element matching it. */
export function fire(container: HTMLElement, target: string, name: string, detail: unknown) {
  const element = container.querySelector(target);
  if (element === null) throw new Error(`no ${target}`);
  act(() => {
    element.dispatchEvent(new CustomEvent(name, { detail, bubbles: true }));
  });
}

/** Types `text` into the `index`th input (from 0) and leaves it. */
export function typeInto(container: HTMLElement, index: number, text: string) {
  const input = container.querySelectorAll('ion-input')[index];
  if (input === undefined) throw new Error(`no input ${String(index)}`);
  act(() => {
    input.dispatchEvent(new CustomEvent('ionInput', { detail: { value: text }, bubbles: true }));
    input.dispatchEvent(new CustomEvent('ionBlur', { detail: {}, bubbles: true }));
  });
}

/** The value property of the `index`th input (from 0). */
export function inputValue(container: HTMLElement, index = 0): unknown {
  return (container.querySelectorAll('ion-input')[index] as unknown as { value: unknown }).value;
}

/**
 * A field that keeps its own value, as the form will: each change is reported to `onChange` and
 * shown again, so a renderer that waits for its new value (a row list opening the row just added)
 * can be driven.
 */
export function ControlledField({
  initial,
  onChange,
  ...props
}: Omit<FieldProps, 'value' | 'onChange' | 'errors' | 'warnings'> &
  Partial<Pick<FieldProps, 'errors' | 'warnings'>> & {
    readonly initial?: unknown;
    readonly onChange: (value: unknown) => void;
  }) {
  const [value, setValue] = useState<unknown>(initial);
  return (
    <FieldView
      errors={[]}
      warnings={[]}
      {...props}
      value={value}
      onChange={(next) => {
        setValue(next);
        onChange(next);
      }}
    />
  );
}

/** Dismisses open Ionic modals and clears the body, for a test's cleanup (see the reference test). */
export async function closeModals() {
  await Promise.all(Array.from(document.querySelectorAll('ion-modal'), (modal) => modal.dismiss()));
}
