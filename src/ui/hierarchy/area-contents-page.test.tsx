// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { AtlasDatabase } from '../../persistence/database.ts';
import type { SummaryRow } from '../../persistence/database.ts';
import { AppProvider, openApp, repositoryFor } from '../app-context.tsx';
import { ProjectGate } from '../projects/project-context.tsx';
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

let n = 0;

/** A database with a project, an Area holding a Panel and a Device, and an empty Area. */
async function seeded() {
  const opened = await openApp(new AtlasDatabase(`hierarchy-${String(++n)}`));
  const repository = repositoryFor(opened.db, { ...opened.session, userName: 'Ann' });
  const save = async (projectId: string, classId: string, data: Record<string, unknown>) => {
    const draft =
      classId === 'project' ? repository.newProject() : repository.newDraft(projectId, classId);
    const saved = await repository.save({ ...draft, data: { ...draft.data, ...data } });
    if (!saved.ok) throw new Error(JSON.stringify(saved.errors));
    return draft.id;
  };
  const project = await save('', 'project', { name: 'Plant' });
  const line = await save(project, 'area', { name: 'Line 1' });
  await save(project, 'area', { name: 'Annex' });
  await save(project, 'panel', { name: 'MCC-1', area: [line] });
  await save(project, 'device', { name: 'VFD-1', area: [line] });
  const services = { ...opened, session: { ...opened.session, userName: 'Ann' }, repository };
  return { services, project, line };
}

function renderAt(
  services: Awaited<ReturnType<typeof seeded>>['services'],
  path: string,
  pattern: string,
  page: React.ReactNode,
) {
  render(
    <AppProvider open={() => Promise.resolve(services)}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path={pattern} element={<ProjectGate>{page}</ProjectGate>} />
        </Routes>
      </MemoryRouter>
    </AppProvider>,
  );
}

describe('hierarchy pages', () => {
  it('list the Areas, and an Area’s records grouped by class', async () => {
    const { services, project, line } = await seeded();
    renderAt(services, `/p/${project}/hierarchy`, '/p/:projectId/hierarchy', <HierarchyPage />);
    expect(await screen.findByText('Annex')).toBeTruthy();
    expect(screen.getByText('Line 1')).toBeTruthy();
    cleanup();
    renderAt(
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
    const opened = await openApp(new AtlasDatabase(`hierarchy-${String(++n)}`));
    const repository = repositoryFor(opened.db, { ...opened.session, userName: 'Ann' });
    const draft = repository.newProject();
    await repository.save({ ...draft, data: { ...draft.data, name: 'Empty' } });
    const services = { ...opened, repository };
    renderAt(services, `/p/${draft.id}/hierarchy`, '/p/:projectId/hierarchy', <HierarchyPage />);
    expect(await screen.findByText(/Nothing here yet/)).toBeTruthy();
  });
});
