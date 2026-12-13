/**
 * Test helpers for screens: an app on a fresh database with a project, a helper to save records
 * into it, and rendering a screen inside the project as the router would.
 *
 * @packageDocumentation
 */
import { render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { AtlasDatabase } from '../../persistence/database.ts';
import { AppProvider, openApp, repositoryFor, type AppServices } from '../app-context.tsx';
import { ProjectGate } from '../projects/project-context.tsx';

let databases = 0;

/** An opened app whose user is Ann, with a project named `projectName`. */
export async function testApp(projectName = 'Plant') {
  const opened = await openApp(new AtlasDatabase(`ui-test-${String(++databases)}`));
  const session = { ...opened.session, userName: 'Ann' };
  const repository = repositoryFor(opened.db, session);
  const services: AppServices = { ...opened, session, repository };
  /** Saves a record of `classId` holding `data` and returns its ID. */
  const save = async (classId: string, data: Record<string, unknown>, projectId = project) => {
    const draft =
      classId === 'project' ? repository.newProject() : repository.newDraft(projectId, classId);
    const saved = await repository.save({ ...draft, data: { ...draft.data, ...data } });
    if (!saved.ok) throw new Error(JSON.stringify(saved.errors));
    return draft.id;
  };
  let project = '';
  project = await save('project', { name: projectName });
  return { services, repository, project, save };
}

/** Another route a test renders beside the first, such as the screen a save goes on to. */
export interface TestRoute {
  readonly pattern: string;
  readonly page: ReactNode;
}

/**
 * Renders `page` at `path`, matched by `pattern` (under `/p/:projectId`), inside the project, with
 * `more` routes beside it.
 */
export function renderInProject(
  services: AppServices,
  path: string,
  pattern: string,
  page: ReactNode,
  more: readonly TestRoute[] = [],
) {
  return render(
    <AppProvider open={() => Promise.resolve(services)}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          {[{ pattern, page }, ...more].map((route) => (
            <Route
              key={route.pattern}
              path={route.pattern}
              element={<ProjectGate>{route.page}</ProjectGate>}
            />
          ))}
        </Routes>
      </MemoryRouter>
    </AppProvider>,
  );
}
