// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ReferenceField } from '../../domain/index.ts';
import { renderInProject, testApp } from '../__fixtures__/test-app.tsx';
import { CurrentTab } from '../current-tab.tsx';
import { FieldView } from './field-view.tsx';
import { linkedIdsOf, LinkPicker } from './reference-field.tsx';

afterEach(async () => {
  // Dismiss open modals and wait: an unmount mid-dismiss makes Ionic's async teardown hit a
  // detached node ("reading 'insertBefore'") after the test has ended.
  await Promise.all(Array.from(document.querySelectorAll('ion-modal'), (modal) => modal.dismiss()));
  cleanup();
  // Ionic moves an open modal to the body, out of React's reach, so cleanup leaves it behind.
  document.body.replaceChildren();
});

const panelField: ReferenceField = {
  id: 'panel',
  type: 'reference',
  label: 'Panel',
  target: 'panel',
  dependsOn: 'area',
  multiple: false,
  required: false,
  hidden: false,
};

const option = (id: string, name: string) => ({ id, name, sortKey: name.toLowerCase() });

describe('linkedIdsOf', () => {
  it('keeps the IDs of a reference value and reads anything else as none', () => {
    expect(linkedIdsOf(['a', 2, 'b'])).toEqual(['a', 'b']);
    expect(linkedIdsOf('a')).toEqual([]);
    expect(linkedIdsOf(undefined)).toEqual([]);
  });
});

describe('ReferenceFieldView', () => {
  it('shows the linked records by name, each opening its record in the current tab', async () => {
    const { services, project, save } = await testApp();
    const panel = await save('panel', { name: 'MCC-1' });
    const unnamed = await save('panel', { name: '' });
    renderInProject(
      services,
      `/p/${project}/device/r/x`,
      '/p/:projectId/device/r/:recordId',
      <CurrentTab tab="device">
        <FieldView
          field={{ ...panelField, multiple: true }}
          path="panel"
          value={[panel, unnamed, 'gone']}
          errors={[]}
          warnings={['Not in the chosen area']}
          onChange={vi.fn()}
        />
      </CurrentTab>,
    );
    const link = (await screen.findByText('MCC-1')).closest('ion-item');
    expect((link as unknown as { routerLink: string }).routerLink).toBe(
      `/p/${project}/device/r/${panel}`,
    );
    expect(screen.getByText('(no name)')).toBeTruthy();
    expect(screen.getByText('Record not found')).toBeTruthy();
    expect(screen.getByText('Not in the chosen area')).toBeTruthy();
    expect(screen.getByText('Change')).toBeTruthy();
  });

  it('opens a picker of the records the filter allows, and hides Choose when read-only', async () => {
    const { services, project, save } = await testApp();
    const north = await save('area', { name: 'North' });
    const south = await save('area', { name: 'South' });
    await save('panel', { name: 'MCC-1', area: [north] });
    await save('panel', { name: 'MCC-9', area: [south] });
    const onChange = vi.fn();
    const view = (readOnly: boolean) => (
      <FieldView
        field={panelField}
        path="panel"
        value={undefined}
        errors={[]}
        warnings={[]}
        onChange={onChange}
        readOnly={readOnly}
        data={{ area: [north] }}
      />
    );
    renderInProject(services, `/p/${project}`, '/p/:projectId', view(true));
    await screen.findByText('Panel');
    expect(screen.queryByText('Choose')).toBeNull();
    cleanup();
    renderInProject(services, `/p/${project}`, '/p/:projectId', view(false));
    fireEvent.click(await screen.findByText('Choose'));
    expect(await screen.findByText('MCC-1')).toBeTruthy();
    expect(screen.queryByText('MCC-9')).toBeNull();
  });
});

describe('LinkPicker', () => {
  const options = [option('a', 'Annex'), option('b', 'Boiler'), option('c', '')];

  it('picks one with a tap, clears with None, and cancels', async () => {
    const onDone = vi.fn();
    render(
      <LinkPicker title="Area" options={options} chosen={['a']} multiple={false} onDone={onDone} />,
    );
    fireEvent.click(await screen.findByText('Boiler'));
    expect(onDone).toHaveBeenLastCalledWith(['b']);
    fireEvent.click(screen.getByText('None'));
    expect(onDone).toHaveBeenLastCalledWith([]);
    fireEvent.click(screen.getByText('Cancel'));
    expect(onDone).toHaveBeenLastCalledWith(undefined);
    expect(screen.getByText('(no name)')).toBeTruthy();
  });

  it('ticks many, then Done gives them in list order', async () => {
    const onDone = vi.fn();
    const { container } = render(
      <LinkPicker title="Area" options={options} chosen={['b']} multiple onDone={onDone} />,
    );
    // Ionic's components finish loading after the render; wait for them before driving one.
    await screen.findByText('Annex');
    expect(screen.queryByText('None')).toBeNull();
    const boxes = container.querySelectorAll('ion-checkbox');
    act(() => {
      boxes[0]?.dispatchEvent(new CustomEvent('ionChange', { detail: { checked: true } }));
    });
    fireEvent.click(screen.getByText('Done'));
    expect(onDone).toHaveBeenLastCalledWith(['a', 'b']);
  });

  it('searches by name, ignoring case', async () => {
    const { container } = render(
      <LinkPicker title="Area" options={options} chosen={[]} multiple={false} onDone={vi.fn()} />,
    );
    const search = container.querySelector('ion-searchbar');
    act(() => {
      search?.dispatchEvent(new CustomEvent('ionInput', { detail: { value: 'BOIL' } }));
    });
    expect(await screen.findByText('Boiler')).toBeTruthy();
    expect(screen.queryByText('Annex')).toBeNull();
    act(() => {
      search?.dispatchEvent(new CustomEvent('ionInput', { detail: { value: 'zzz' } }));
    });
    expect(await screen.findByText('Nothing matches')).toBeTruthy();
  });

  it('says when there is nothing to choose', async () => {
    render(<LinkPicker title="Area" options={[]} chosen={[]} multiple={false} onDone={vi.fn()} />);
    expect(await screen.findByText('No Area to choose from yet')).toBeTruthy();
  });
});
