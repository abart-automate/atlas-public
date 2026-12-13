/**
 * The open project (Phase 5 A4): every screen under `/p/<project>/` reads it with
 * {@link useProject}. Opening a project makes it the one the app opens on next time; a link to a
 * project that is not on this phone (deleted, or never imported) goes to the project list.
 *
 * @packageDocumentation
 */
import { IonButton, IonButtons, IonIcon } from '@ionic/react';
import { chevronDown } from 'ionicons/icons';
import { createContext, useCallback, useContext, useEffect, type ReactNode } from 'react';
import { useParams } from 'react-router-dom';
import { recordKeys, recordValues } from '../../domain/index.ts';
import { useApp } from '../app-context.tsx';
import { FIRST_TAB, projectsPath, tabPath } from '../routes.ts';
import { Redirect } from '../redirect.tsx';
import { useLoad } from '../use-load.ts';

/** The open project. */
export interface OpenProject {
  readonly id: string;
  readonly name: string;
  /** Reads the project record again (after its name changes). */
  readonly reload: () => void;
}

const ProjectContext = createContext<OpenProject | undefined>(undefined);

/** The open project. Only inside {@link ProjectGate}. */
export function useProject(): OpenProject {
  const project = useContext(ProjectContext);
  if (project === undefined) throw new Error('useProject is used outside ProjectGate');
  return project;
}

/** Whether `row` is a live project record (its ID is its project's). */
function isLiveProject(row: {
  readonly id: string;
  readonly projectId: string;
  readonly deleted: boolean;
}): boolean {
  return row.id === row.projectId && !row.deleted;
}

/**
 * Renders `children` for the project in the route (`:projectId`), once it is read; sends a link to
 * a project not on this phone to the project list.
 */
export function ProjectGate({ children }: { readonly children: ReactNode }) {
  const { repository } = useApp();
  const { projectId = '' } = useParams();
  const read = useCallback(async () => {
    const row = await repository.get(projectId);
    if (row === undefined || !isLiveProject(row)) return undefined;
    return { id: row.id, name: recordKeys(recordValues(row)).name };
  }, [repository, projectId]);
  const project = useLoad(read);
  const found = project.state === 'ready' ? project.value : undefined;
  useEffect(() => {
    if (found !== undefined) void repository.settings.setCurrentProject(found.id);
  }, [repository, found]);
  if (project.state === 'loading') return null;
  if (found === undefined) return <Redirect to={projectsPath()} />;
  return (
    <ProjectContext.Provider value={{ ...found, reload: project.reload }}>
      {children}
    </ProjectContext.Provider>
  );
}

/** Where the app opens: the current project's first tab, or the project list. */
export function StartRedirect() {
  const { repository } = useApp();
  const read = useCallback(async () => {
    const current = await repository.settings.currentProject();
    const row = current === undefined ? undefined : await repository.get(current);
    return row !== undefined && isLiveProject(row) ? tabPath(row.id, FIRST_TAB) : projectsPath();
  }, [repository]);
  const start = useLoad(read);
  if (start.state === 'loading') return null;
  return <Redirect to={start.state === 'ready' ? start.value : projectsPath()} />;
}

/** The header button naming the open project; it opens the project list. */
export function ProjectButton() {
  const { name } = useProject();
  return (
    <IonButtons slot="start">
      <IonButton
        routerLink={projectsPath()}
        routerDirection="back"
        aria-label={`Projects (open: ${name})`}
      >
        {name}
        <IonIcon slot="end" icon={chevronDown} aria-hidden="true" />
      </IonButton>
    </IonButtons>
  );
}
