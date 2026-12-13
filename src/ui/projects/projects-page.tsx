/**
 * The project list (Phase 5 A4): every project on this phone with its record count and completion;
 * open one, create one, or delete one (DECISIONS › Databases: its records are tombstoned, so an
 * import can still merge with them).
 *
 * @packageDocumentation
 */
import {
  IonButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonIcon,
  IonItem,
  IonItemOption,
  IonItemOptions,
  IonItemSliding,
  IonLabel,
  IonList,
  IonNote,
  IonTitle,
  IonToolbar,
  useIonAlert,
} from '@ionic/react';
import { add } from 'ionicons/icons';
import { useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { completionPercent, recordKeys, recordValues } from '../../domain/index.ts';
import type { RollupRow } from '../../persistence/database.ts';
import { useApp } from '../app-context.tsx';
import { FIRST_TAB, tabPath } from '../routes.ts';
import { useLoad } from '../use-load.ts';

/** One row of the list. */
interface ProjectRow {
  readonly id: string;
  readonly name: string;
  readonly rollup: RollupRow;
}

/** "12 records · 40% complete", or "No records yet". */
export function projectSummary(rollup: Pick<RollupRow, 'counts' | 'completion'>): string {
  const records = Object.values(rollup.counts).reduce((sum, count) => sum + count, 0);
  if (records === 0) return 'No records yet';
  const noun = records === 1 ? 'record' : 'records';
  return `${String(records)} ${noun} · ${String(completionPercent(rollup.completion))}% complete`;
}

/** The project list page. */
export function ProjectsPage() {
  const { repository } = useApp();
  const navigate = useNavigate();
  const [alert] = useIonAlert();
  const read = useCallback(async (): Promise<ProjectRow[]> => {
    const rows = await repository.projects();
    return Promise.all(
      rows.map(async (row) => ({
        id: row.id,
        name: recordKeys(recordValues(row)).name,
        rollup: await repository.rollup(row.id),
      })),
    );
  }, [repository]);
  const projects = useLoad(read);

  const open = async (projectId: string) => {
    await repository.settings.setCurrentProject(projectId);
    await navigate(tabPath(projectId, FIRST_TAB));
  };

  const create = () => {
    void alert({
      header: 'New project',
      message: 'A project is one site. You can add its details later.',
      inputs: [{ name: 'name', placeholder: 'Name', attributes: { autocapitalize: 'words' } }],
      buttons: [
        { text: 'Cancel', role: 'cancel' },
        {
          text: 'Create',
          handler: (values: { name?: string }) => {
            const name = (values.name ?? '').trim();
            if (name === '') return false;
            const draft = repository.newProject();
            void repository
              .save({ ...draft, data: { ...draft.data, name } })
              .then(async (saved) => {
                if (saved.ok) await open(draft.id);
                else void alert(saved.errors.map((error) => error.message).join('\n'));
              });
            return true;
          },
        },
      ],
    });
  };

  const remove = (project: ProjectRow) => {
    void alert({
      header: `Delete “${project.name}”?`,
      message:
        'It leaves the list on this phone. Its records are kept as deleted, so exports from other phones still merge correctly.',
      buttons: [
        { text: 'Cancel', role: 'cancel' },
        {
          text: 'Delete',
          role: 'destructive',
          handler: () => {
            void (async () => {
              await repository.deleteProject(project.id);
              if ((await repository.settings.currentProject()) === project.id) {
                await repository.settings.setCurrentProject(undefined);
              }
              projects.reload();
            })();
          },
        },
      ],
    });
  };

  return (
    <div className="ion-page">
      <IonHeader>
        <IonToolbar>
          <IonTitle>Projects</IonTitle>
          <IonButtons slot="end">
            <IonButton onClick={create} aria-label="New project">
              <IonIcon slot="icon-only" icon={add} />
            </IonButton>
          </IonButtons>
        </IonToolbar>
      </IonHeader>
      <IonContent fullscreen>
        <IonHeader collapse="condense">
          <IonToolbar>
            <IonTitle size="large">Projects</IonTitle>
          </IonToolbar>
        </IonHeader>
        {projects.state === 'failed' && (
          <p role="alert" className="ion-padding">
            {`Could not read the projects: ${String(projects.error)}`}
          </p>
        )}
        {projects.state === 'ready' && projects.value.length === 0 && (
          <div className="ion-padding">
            <p>
              No projects on this phone yet. Create one, or import an export from another phone.
            </p>
            <IonButton expand="block" onClick={create}>
              New project
            </IonButton>
          </div>
        )}
        {projects.state === 'ready' && projects.value.length > 0 && (
          <IonList inset>
            {projects.value.map((project) => (
              <IonItemSliding key={project.id}>
                <IonItem
                  button
                  detail
                  onClick={() => {
                    void open(project.id);
                  }}
                >
                  <IonLabel>
                    <h2>{project.name}</h2>
                    <IonNote>{projectSummary(project.rollup)}</IonNote>
                  </IonLabel>
                </IonItem>
                <IonItemOptions side="end">
                  <IonItemOption
                    color="danger"
                    onClick={() => {
                      remove(project);
                    }}
                  >
                    Delete
                  </IonItemOption>
                </IonItemOptions>
              </IonItemSliding>
            ))}
          </IonList>
        )}
      </IonContent>
    </div>
  );
}
