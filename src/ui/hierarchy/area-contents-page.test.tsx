// @vitest-environment jsdom
import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { SummaryRow } from '../../persistence/database.ts';
import { renderInProject, testApp } from '../__fixtures__/test-app.tsx';
import { AreaContentsPage, groupByClass } from './area-contents-page.tsx';
import { HierarchyPage } from './hierarchy-page.tsx';

afterEach(cleanup);

const row = (id: string, classId: string, name: string): SummaryRow => ({
  id,
  projectId: 'p1',
  classId,
  name,
  sortKey: name,
  completion: { done: 0, total: 1 },
  columns: {},
});

describe('groupByClass', () => {
  it('groups by class in navigation order with the lists’ labels, keeping row order', () => {
    const groups = groupByClass([
      row('d2', 'device', 'B'),
      row('c1', 'controller', 'PLC'),
      row('p1', 'panel', 'MCC'),
      row('d1', 'device', 'A'),
      row('x1', 'card', 'Card'),
    ]);
    expect(groups.map((g) => [g.label, g.rows.map((r) => r.id)])).toEqual([
      ['Panels', ['p1']],
      ['Devices', ['d2', 'd1']],
      ['Controllers', ['c1']],
      ['Card', ['x1']],
    ]);
  });
});

/** A project with an Area holding a Panel and a Device, and an empty Area. */
async function seeded() {
  const { services, project, save } = await testApp();
  const line = await save('area', { name: 'Line 1' });
  await save('area', { name: 'Annex' });
  await save('panel', { name: 'MCC-1', area: [line] });
  await save('device', { name: 'VFD-1', area: [line] });
  return { services, project, line };
}

describe('hierarchy pages', () => {
  it('list the Areas, and an Area’s records grouped by class', async () => {
    const { services, project, line } = await seeded();
    renderInProject(
      services,
      `/p/${project}/hierarchy`,
      '/p/:projectId/hierarchy',
      <HierarchyPage />,
    );
    expect(await screen.findByText('Annex')).toBeTruthy();
    expect(screen.getByText('Line 1')).toBeTruthy();
    cleanup();
    renderInProject(
      services,
      `/p/${project}/hierarchy/in/${line}`,
      '/p/:projectId/hierarchy/in/:recordId',
      <AreaContentsPage />,
    );
    expect(await screen.findByText('MCC-1')).toBeTruthy();
    expect(screen.getByText('Panels')).toBeTruthy();
    expect(screen.getByText('Devices')).toBeTruthy();
    expect(screen.getByText('VFD-1')).toBeTruthy();
    expect(screen.getByText('Details')).toBeTruthy();
  });

  it('say when there is nothing yet', async () => {
    const { services, project } = await testApp('Empty');
    renderInProject(
      services,
      `/p/${project}/hierarchy`,
      '/p/:projectId/hierarchy',
      <HierarchyPage />,
    );
    expect(await screen.findByText(/Nothing here yet/)).toBeTruthy();
  });
});
