// @vitest-environment jsdom
import { act, cleanup, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { renderInProject, testApp } from '../__fixtures__/test-app.tsx';
import { ClassListPage, listNames } from './class-list-page.tsx';
import { SUMMARY_PAGE_SIZE, useSummaryPages } from './use-summary-pages.ts';

afterEach(cleanup);

describe('list helpers', () => {
  it('name a list by its navigation label, else its class label', () => {
    expect(listNames('device')).toEqual({ plural: 'Devices', one: 'Device' });
    expect(listNames('card')).toEqual({ plural: 'Card', one: 'Card' });
    expect(listNames('nothing')).toEqual({ plural: 'nothing', one: 'nothing' });
  });
});

describe('ClassListPage', () => {
  it('lists the class as cards in natural order, with places, description and completion', async () => {
    const { services, project, save } = await testApp();
    const line = await save('area', { name: 'Line 1' });
    const mcc = await save('panel', { name: 'MCC-1', area: [line] });
    await save('device', { name: 'VFD-10' });
    await save('device', {
      name: 'vfd-2',
      area: [line],
      panel: [mcc],
      description: 'Conveyor drive',
    });
    await save('device', { name: 'VFD-1' });
    renderInProject(
      services,
      `/p/${project}/devices`,
      '/p/:projectId/devices',
      <ClassListPage classId="device" root />,
    );
    await screen.findByText('VFD-10');
    const cards = [...document.querySelectorAll('ion-card')];
    expect(cards.map((card) => card.querySelector('h2')?.textContent)).toEqual([
      'VFD-1',
      'vfd-2',
      'VFD-10',
    ]);
    expect(await screen.findByText('Line 1 / MCC-1')).toBeTruthy();
    expect(screen.getByText('Conveyor drive')).toBeTruthy();
    expect(screen.getAllByText(/^\d+%$/)).toHaveLength(3);
    expect(cards[0]?.href).toMatch(new RegExp(`^/p/${project}/[a-z-]+/r/`));
    expect(screen.getAllByText('Devices').length).toBeGreaterThan(0);
  });

  it('show a Panel’s counts and both bars', async () => {
    const { services, project, save } = await testApp();
    const mcc = await save('panel', { name: 'MCC-1' });
    await save('device', { name: 'VFD-1', panel: [mcc] });
    await save('device', { name: 'VFD-2', panel: [mcc] });
    renderInProject(
      services,
      `/p/${project}/panels`,
      '/p/:projectId/panels',
      <ClassListPage classId="panel" root />,
    );
    expect(await screen.findByRole('img', { name: '2 Devices' })).toBeTruthy();
    expect(screen.getByRole('img', { name: '0 Power' })).toBeTruthy();
    expect(screen.getByText(listNames('panel').one)).toBeTruthy();
    expect(screen.getByText('Contents')).toBeTruthy();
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
    expect(result.current.facts.size).toBe(SUMMARY_PAGE_SIZE);
    expect(result.current.facts.get(result.current.rows[0]?.id ?? '')?.panelName).toBeUndefined();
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
    expect(result.current.facts.size).toBe(SUMMARY_PAGE_SIZE + 5);
    expect(result.current.facts.get(result.current.rows.at(-1)?.id ?? '')?.panelName).toBe('MCC-1');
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
