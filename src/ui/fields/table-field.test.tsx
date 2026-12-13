// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TableField } from '../../domain/index.ts';
import { closeModals, ControlledField } from '../__fixtures__/field-test.tsx';
import { renderInProject, testApp } from '../__fixtures__/test-app.tsx';
import { moveRow } from './row-list.tsx';
import { tableRowSummary } from './table-field.tsx';
import { valueText } from './value-text.ts';

afterEach(async () => {
  await closeModals();
  cleanup();
  document.body.replaceChildren();
});

const wiring: TableField = {
  id: 'wiring',
  type: 'table',
  label: 'Wiring',
  required: true,
  hidden: false,
  columns: [
    { id: 'terminal', type: 'text', label: 'Terminal', required: false, hidden: false },
    { id: 'wireLabel', type: 'text', label: 'Wire label', required: false, hidden: false },
    { id: 'gauge', type: 'number', label: 'Gauge', unit: 'AWG', required: false, hidden: false },
  ],
};

/** Renders the wiring table holding `initial`, with extra props. */
async function showTable(initial: unknown, props: Record<string, unknown> = {}) {
  const { services, project } = await testApp();
  const onChange = vi.fn();
  const view = renderInProject(
    services,
    `/p/${project}`,
    '/p/:projectId',
    <ControlledField
      field={wiring}
      path="wiring"
      initial={initial}
      onChange={onChange}
      {...props}
    />,
  );
  await screen.findByText('Wiring *');
  return { ...view, onChange };
}

/** Fires an Ionic event on `element`. */
function fireOn(element: Element | null | undefined, name: string, detail: unknown) {
  if (element === null || element === undefined) throw new Error(`nothing to fire ${name} on`);
  act(() => {
    element.dispatchEvent(new CustomEvent(name, { detail, bubbles: true }));
  });
}

/** The open row sheet. */
function sheet(): HTMLElement {
  const modal = document.querySelector('ion-modal');
  if (modal === null) throw new Error('no sheet');
  return modal;
}

const rows = [{ id: 'r1', terminal: 'X1:1', wireLabel: '101', gauge: { value: 14 } }, { id: 'r2' }];

describe('valueText', () => {
  it('reads each simple value as short text', () => {
    expect(valueText(' A ')).toBe('A');
    expect(valueText(true)).toBe('Yes');
    expect(valueText(false)).toBe('No');
    expect(valueText({ value: 24, unit: 'V' })).toBe('24 V');
    expect(valueText({ value: 14 }, wiring.columns[2])).toBe('14 AWG');
    expect(valueText({ value: 3 })).toBe('3');
    expect(valueText({ value: 'x' })).toBe('');
    expect(valueText(undefined)).toBe('');
    const phase = {
      id: 'phase',
      type: 'enum',
      label: 'Phase',
      required: false,
      hidden: false,
      options: [{ value: 'three', label: 'Three' }],
    } as const;
    expect(valueText('three', phase)).toBe('Three');
    expect(valueText('gone', phase)).toBe('gone');
  });
});

describe('moveRow and tableRowSummary', () => {
  it('moves a row', () => {
    expect(moveRow(['a', 'b', 'c'], 0, 2)).toEqual(['b', 'c', 'a']);
    expect(moveRow(['a', 'b', 'c'], 2, 0)).toEqual(['c', 'a', 'b']);
    expect(moveRow(['a'], 3, 0)).toEqual(['a']);
  });

  it('titles a row by its first filled cell', () => {
    expect(tableRowSummary(wiring, rows[0] as never)).toEqual({
      title: 'X1:1',
      detail: '101 · 14 AWG',
    });
    expect(tableRowSummary(wiring, { id: 'r', wireLabel: '7' })).toEqual({
      title: '7',
      detail: '',
    });
    expect(tableRowSummary(wiring, { id: 'r' }).title).toBe('(empty row)');
  });
});

describe('TableFieldView', () => {
  it('lists the rows, and says when there are none', async () => {
    const { container } = await showTable(rows);
    expect(screen.getByText('X1:1')).toBeTruthy();
    expect(screen.getByText('101 · 14 AWG')).toBeTruthy();
    expect(screen.getByText('(empty row)')).toBeTruthy();
    expect(screen.queryByText('None yet')).toBeNull();
    expect(container.querySelectorAll('ion-item-sliding')).toHaveLength(2);
    cleanup();
    await showTable(undefined);
    expect(screen.getByText('None yet')).toBeTruthy();
    expect(screen.queryByText('Reorder')).toBeNull();
  });

  it('adds a row with a new ID and opens it, and each cell edit commits the list', async () => {
    const { onChange } = await showTable(rows);
    fireEvent.click(screen.getByText('Add'));
    const added = (onChange.mock.lastCall?.[0] as { id: string }[])[2];
    expect(added?.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(await screen.findByText('Done')).toBeTruthy();
    const inputs = document.querySelectorAll('ion-modal ion-input');
    expect(inputs).toHaveLength(3);
    fireOn(inputs[0], 'ionInput', { value: 'X1:3' });
    fireOn(inputs[0], 'ionBlur', {});
    fireOn(inputs[2], 'ionInput', { value: '16' });
    fireOn(inputs[2], 'ionBlur', {});
    expect(onChange).toHaveBeenLastCalledWith([
      ...rows,
      { id: added?.id, terminal: 'X1:3', gauge: { value: 16 } },
    ]);
  });

  it('opens a row with a tap, and Delete in its sheet removes it', async () => {
    const { onChange } = await showTable(rows);
    fireEvent.click(screen.getByText('X1:1'));
    await screen.findByText('Done');
    fireEvent.click(within(sheet()).getByText('Delete'));
    expect(onChange).toHaveBeenLastCalledWith([{ id: 'r2' }]);
  });

  it('removes a row with a swipe', async () => {
    const { container, onChange } = await showTable(rows);
    fireEvent.click(container.querySelectorAll('ion-item-option')[1] as Element);
    expect(onChange).toHaveBeenLastCalledWith([rows[0]]);
  });

  it('reorders rows by dragging once Reorder is on', async () => {
    const { container, onChange } = await showTable(rows);
    const group = container.querySelector('ion-reorder-group') as unknown as { disabled: boolean };
    expect(group.disabled).toBe(true);
    fireEvent.click(screen.getByText('Reorder'));
    expect(screen.queryByText('Add')).toBeNull();
    await waitFor(() => {
      expect(group.disabled).toBe(false);
    });
    const complete = vi.fn();
    fireOn(container.querySelector('ion-reorder-group'), 'ionItemReorder', {
      from: 1,
      to: 0,
      complete,
    });
    expect(complete).toHaveBeenCalled();
    expect(onChange).toHaveBeenLastCalledWith([rows[1], rows[0]]);
    fireEvent.click(screen.getByText('Done'));
    expect(screen.getByText('Add')).toBeTruthy();
  });

  it('marks a row with issues and shows them under its cell', async () => {
    await showTable(rows, {
      innerIssues: {
        errors: [{ path: 'wiring.0.gauge', message: 'Too thick' }],
        warnings: [{ path: 'wiring.10.terminal', message: 'Elsewhere' }],
      },
    });
    expect(screen.getAllByText('Check')).toHaveLength(1);
    fireEvent.click(screen.getByText('X1:1'));
    expect(await screen.findByText('Too thick')).toBeTruthy();
    expect(screen.queryByText('Elsewhere')).toBeNull();
  });

  it('shows rows read-only: no Add, no Delete', async () => {
    await showTable(rows, { readOnly: true });
    expect(screen.queryByText('Add')).toBeNull();
    expect(screen.queryByText('Reorder')).toBeNull();
    fireEvent.click(screen.getByText('X1:1'));
    await screen.findByText('Done');
    expect(screen.queryByText('Delete')).toBeNull();
  });
});
