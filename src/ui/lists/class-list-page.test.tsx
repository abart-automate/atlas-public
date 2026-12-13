// @vitest-environment jsdom
import { act, cleanup, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { SummaryRow } from '../../persistence/database.ts';
import { renderInProject, testApp } from '../__fixtures__/test-app.tsx';
import { ClassListPage, listNames, panelNote } from './class-list-page.tsx';
import { SUMMARY_PAGE_SIZE, useSummaryPages } from './use-summary-pages.ts';

afterEach(cleanup);

const row = (panelId?: string): SummaryRow => ({
  id: 'd1',
  projectId: 'p1',
  classId: 'device',
  name: 'VFD-1',
  sortKey: 'vfd-1',
  ...(panelId === undefined ? {} : { panelId }),
  completion: { done: 0, total: 1 },
  columns: {},
});

describe('list helpers', () => {
  it('name a list by its navigation label, else its class label', () => {
    expect(listNames('device')).toEqual({ plural: 'Devices', one: 'Device' });
    expect(listNames('card')).toEqual({ plural: 'Card', one: 'Card' });
    expect(listNames('nothing')).toEqual({ plural: 'nothing', one: 'nothing' });
  });

  it('note the Panel a row sits in when its name is known', () => {
    const names = new Map([
      ['m1', 'MCC-1'],
      ['m2', ''],
    ]);
    expect(panelNote(row('m1'), 'Panel', names)).toBe('Panel: MCC-1');
    expect(panelNote(row('m2'), 'Panel', names)).toBe('Panel: Unnamed');
    expect(panelNote(row('m3'), 'Panel', names)).toBeUndefined();
    expect(panelNote(row(), 'Panel', names)).toBeUndefined();
  });
});

describe('ClassListPage', () => {
  it('lists the class in natural order with its Panel, completion and a New button', async () => {
    const { services, project, save } = await testApp();
    const mcc = await save('panel', { name: 'MCC-1' });
    await save('device', { name: 'VFD-10' });
    await save('device', { name: 'vfd-2', panel: [mcc] });
    await save('device', { name: 'VFD-1' });
    await save('panel', { name: 'Not a device' });
    renderInProject(
      services,
      `/p/${project}/devices`,
      '/p/:projectId/devices',
      <ClassListPage classId="device" root />,
    );
    await screen.findByText('VFD-10');
    const names = [...document.querySelectorAll('ion-item')].map(
      (item) =>
        item.querySelector('h2')?.textContent ?? item.querySelector('ion-label')?.textContent,
    );
    expect(names).toEqual(['VFD-1', 'vfd-2', 'VFD-10']);
    expect(screen.getByText('Panel: MCC-1')).toBeTruthy();
    expect(screen.getAllByText(/^\d+%$/)).toHaveLength(3);
    const links = [...document.querySelectorAll('ion-item')].map((item) => item.href);
    expect(links[0]).toMatch(new RegExp(`^/p/${project}/[a-z-]+/r/`));
    expect(screen.getAllByText('Devices').length).toBeGreaterThan(0);
  });

  it('reads the class from the route and offers a first record when the list is empty', async () => {
    const { services, project } = await testApp();
    renderInProject(
      services,
      `/p/${project}/more/list/power`,
      '/p/:projectId/more/list/:classId',
      <ClassListPage />,
    );
    expect(await screen.findByText('No Power yet.')).toBeTruthy();
    expect(screen.getByText('New Power')).toBeTruthy();
  });
});

describe('useSummaryPages', () => {
  it('reads a page at a time after the last row, then stops at the end', async () => {
    const { repository, project, save } = await testApp();
    const mcc = await save('panel', { name: 'MCC-1' });
    for (let n = 1; n <= SUMMARY_PAGE_SIZE + 5; n++) {
      await save('device', {
        name: `D-${String(n)}`,
        ...(n > SUMMARY_PAGE_SIZE ? { panel: [mcc] } : {}),
      });
    }
    const { result } = renderHook(() => useSummaryPages(repository, project, 'device'));
    await waitFor(() => {
      expect(result.current.state).toBe('ready');
    });
    expect(result.current.rows).toHaveLength(SUMMARY_PAGE_SIZE);
    expect(result.current.done).toBe(false);
    expect(result.current.panelNames.size).toBe(0);
    await act(() => result.current.more());
    expect(result.current.rows.map((r) => r.name).slice(-6)).toEqual([
      'D-50',
      'D-51',
      'D-52',
      'D-53',
      'D-54',
      'D-55',
    ]);
    expect(result.current.rows[0]?.name).toBe('D-1');
    expect(result.current.done).toBe(true);
    expect(result.current.panelNames.get(mcc)).toBe('MCC-1');
    await act(() => result.current.more());
    expect(result.current.rows).toHaveLength(SUMMARY_PAGE_SIZE + 5);
  });

  it('shows a failed read', async () => {
    const { repository, project } = await testApp();
    const broken = Object.create(repository) as typeof repository;
    broken.summaryPage = () => Promise.reject(new Error('disk'));
    const { result } = renderHook(() => useSummaryPages(broken, project, 'device'));
    await waitFor(() => {
      expect(result.current.state).toBe('failed');
    });
    expect(String(result.current.error)).toContain('disk');
  });
});
