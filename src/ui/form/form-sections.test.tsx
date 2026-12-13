// @vitest-environment jsdom
import { act, cleanup, render, renderHook, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  defineClass,
  identity,
  include,
  nest,
  recordCompletion,
  withUserAttributes,
  type FieldDefinition,
} from '../../domain/index.ts';
import { base, fire } from '../__fixtures__/field-test.tsx';
import { testApp } from '../__fixtures__/test-app.tsx';
import { AppProvider } from '../app-context.tsx';
import type { FieldProps } from '../fields/field-props.ts';
import {
  CompletionNote,
  FormSections,
  shownSections,
  useCollapsedSections,
} from './form-sections.tsx';

afterEach(cleanup);

/**
 * A class with every kind of section: a shared group (General), loose fields (Details, one
 * hidden), a nested group (Nameplate) and a nested group that applies only to motors (Motor).
 */
const machine = defineClass({
  id: 'machine',
  label: 'Machine',
  version: 1,
  parts: [
    include(identity),
    {
      ...base,
      id: 'kind',
      type: 'enum',
      label: 'Kind',
      required: true,
      options: [
        { value: 'motor', label: 'Motor' },
        { value: 'pump', label: 'Pump' },
      ],
    },
    { ...base, id: 'secret', type: 'text', label: 'Secret', hidden: true },
    nest('nameplate', 'Nameplate', [
      { ...base, id: 'voltage', type: 'number', label: 'Voltage', unit: 'V', required: true },
      { ...base, id: 'serial', type: 'text', label: 'Serial' },
    ]),
    nest('motor', 'Motor', [{ ...base, id: 'poles', type: 'number', label: 'Poles' }], {
      when: { path: 'kind', values: ['motor'] },
    }),
  ],
});

/** Props of a field read from `data`, with no issues; changes go nowhere. */
function propsFrom(data: Readonly<Record<string, unknown>>) {
  return (field: FieldDefinition, path: string): FieldProps => ({
    field,
    path,
    value: data[field.id],
    errors: [],
    warnings: [],
    onChange: () => undefined,
    data,
  });
}

/** Renders the sections of `definition` holding `data`, with `collapsed` closed. */
function showSections(
  data: Readonly<Record<string, unknown>>,
  collapsed: readonly string[] = [],
  definition = machine,
) {
  const onCollapsedChange = vi.fn();
  const view = render(
    <FormSections
      definition={definition}
      data={data}
      completion={recordCompletion(definition, data)}
      fieldProps={propsFrom(data)}
      collapsed={collapsed}
      onCollapsedChange={onCollapsedChange}
    />,
  );
  return { ...view, onCollapsedChange };
}

/** The headers of the sections shown, as their text. */
function headers(container: HTMLElement): string[] {
  return Array.from(container.querySelectorAll('[slot="header"]'), (item) => item.textContent);
}

/** The accordion of section `id` (Ionic sets `value` as a property, not an attribute). */
function sectionOf(container: HTMLElement, id: string): Element | undefined {
  return Array.from(container.querySelectorAll('ion-accordion')).find(
    (accordion) => (accordion as unknown as { value: unknown }).value === id,
  );
}

/** The open sections, as the accordion group was given them. */
function openIds(container: HTMLElement): unknown {
  return (container.querySelector('ion-accordion-group') as unknown as { value: unknown }).value;
}

describe('FormSections', () => {
  it('shows one section per form section that applies, each with its own %', () => {
    const { container } = showSections({ name: 'M1', kind: 'pump' });
    // General: name done (1/1). Details: kind done (1/1). Nameplate: voltage missing (0/1).
    // Motor does not apply to a pump.
    expect(headers(container)).toEqual(['General100%', 'Details100%', 'Nameplate0%']);
  });

  it('shows a section that applies once its condition is met, and leaves hidden fields out', () => {
    const { container } = showSections({ kind: 'motor' });
    expect(headers(container)).toEqual(['General0%', 'Details100%', 'Nameplate0%', 'Motor100%']);
    // Details holds Kind (a select) and the hidden Secret (a text input, not shown).
    const details = sectionOf(container, 'details');
    expect(details?.querySelectorAll('ion-select')).toHaveLength(1);
    expect(details?.querySelectorAll('ion-input')).toHaveLength(0);
  });

  it('shows a nested group under its section header, without a second heading', () => {
    const { container } = showSections({});
    const nameplate = sectionOf(container, 'nameplate');
    expect(nameplate?.querySelector('ion-item-group')).not.toBeNull();
    expect(nameplate?.querySelector('ion-item-divider')).toBeNull();
    expect(nameplate?.querySelectorAll('ion-input')).toHaveLength(2);
  });

  it('shows custom fields as their own section', () => {
    const { definition } = withUserAttributes(machine, {
      machine: [{ id: 'colour', type: 'text', label: 'Colour' }],
    });
    const { container } = showSections({}, [], definition);
    expect(headers(container).at(-1)).toBe('Custom fields100%');
    const custom = sectionOf(container, 'userData');
    expect(custom?.querySelectorAll('ion-input')).toHaveLength(1);
    expect(custom?.querySelector('ion-item-divider')).toBeNull();
  });

  it('leaves out a custom fields section whose attributes are all retired', () => {
    const { definition } = withUserAttributes(machine, {
      machine: [{ id: 'colour', type: 'text', label: 'Colour', retired: true }],
    });
    expect(headers(showSections({}, [], definition).container)).not.toContain('Custom fields100%');
  });

  it('opens every section but the collapsed ones', () => {
    const { container } = showSections({}, ['details', 'gone']);
    expect(openIds(container)).toEqual(['identity', 'nameplate']);
  });

  it('reports the collapsed sections when the user opens or closes one', () => {
    const { container, onCollapsedChange } = showSections({ kind: 'pump' }, ['motor']);
    fire(container, 'ion-accordion-group', 'ionChange', { value: ['nameplate'] });
    // Motor is not shown for a pump, so it stays as the user left it.
    expect(onCollapsedChange).toHaveBeenCalledWith(['motor', 'identity', 'details']);
  });

  it('ignores the change events of fields inside the sections', () => {
    const { container, onCollapsedChange } = showSections({});
    fire(container, 'ion-select', 'ionChange', { value: 'motor' });
    expect(onCollapsedChange).not.toHaveBeenCalled();
  });
});

describe('shownSections', () => {
  it('gives a section no completion of its own when the completion lacks it', () => {
    const [general] = shownSections(machine, {}, { done: 0, total: 0, sections: [] });
    expect(general?.completion).toEqual({ done: 0, total: 0 });
  });
});

describe('CompletionNote', () => {
  it('shows the record’s completion, rounded down', () => {
    render(<CompletionNote completion={{ done: 2, total: 3 }} />);
    expect(screen.getByText('66% complete')).toBeTruthy();
  });
});

describe('useCollapsedSections', () => {
  async function withApp() {
    const app = await testApp();
    const wrapper = ({ children }: { readonly children: ReactNode }) => (
      <AppProvider open={() => Promise.resolve(app.services)}>{children}</AppProvider>
    );
    return { ...app, wrapper };
  }

  it('reads the collapsed sections of the class, and stores a change', async () => {
    const app = await withApp();
    await app.repository.settings.setCollapsedSections('panel', ['nameplate']);
    const { result } = renderHook(() => useCollapsedSections('panel'), { wrapper: app.wrapper });
    await waitFor(() => {
      expect(result.current.collapsed).toEqual(['nameplate']);
    });
    act(() => {
      result.current.setCollapsed(['nameplate', 'details']);
    });
    expect(result.current.collapsed).toEqual(['nameplate', 'details']);
    await waitFor(async () => {
      expect(await app.repository.settings.collapsedSections('panel')).toEqual([
        'nameplate',
        'details',
      ]);
    });
    expect(await app.repository.settings.collapsedSections('device')).toEqual([]);
  });

  it('shows every section open when the setting cannot be read', async () => {
    const app = await withApp();
    vi.spyOn(app.repository.settings, 'collapsedSections').mockRejectedValue(new Error('closed'));
    const { result } = renderHook(() => useCollapsedSections('panel'), { wrapper: app.wrapper });
    await waitFor(() => {
      expect(result.current.collapsed).toEqual([]);
    });
  });
});
