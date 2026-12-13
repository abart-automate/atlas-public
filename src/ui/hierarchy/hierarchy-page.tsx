/**
 * The Hierarchy tab, interim (Phase 5 A6; DECISIONS › Phase 5 planning): the project's Areas as a
 * list, each opening the records placed in it. The tree with roll-ups replaces it in Phase 6.
 *
 * @packageDocumentation
 */
import { IonButton, IonButtons, IonIcon, IonList } from '@ionic/react';
import { add } from 'ionicons/icons';
import { useCallback } from 'react';
import { CLASSES, HIERARCHY_CLASS_ID } from '../../domain/index.ts';
import { useApp } from '../app-context.tsx';
import { SummaryItem } from '../lists/summary-item.tsx';
import { PlaceholderPage } from '../placeholder-page.tsx';
import { ProjectButton, useProject } from '../projects/project-context.tsx';
import { contentsPath, FIRST_TAB, newRecordPath } from '../routes.ts';
import { useLoad } from '../use-load.ts';

/** More Areas than any site has; the Phase 6 tree pages through them. */
const AREA_LIMIT = 1000;

/** The Hierarchy tab's page. */
export function HierarchyPage() {
  const { repository } = useApp();
  const project = useProject();
  const label = CLASSES.get(HIERARCHY_CLASS_ID)?.label ?? HIERARCHY_CLASS_ID;
  const read = useCallback(
    () => repository.summaryPage(project.id, HIERARCHY_CLASS_ID, { limit: AREA_LIMIT }),
    [repository, project.id],
  );
  const areas = useLoad(read);
  const newArea = newRecordPath(project.id, FIRST_TAB, HIERARCHY_CLASS_ID);
  return (
    <PlaceholderPage
      title="Hierarchy"
      start={<ProjectButton />}
      end={
        <IonButtons slot="end">
          <IonButton routerLink={newArea} aria-label={`New ${label}`}>
            <IonIcon slot="icon-only" icon={add} />
          </IonButton>
        </IonButtons>
      }
    >
      {areas.state === 'failed' && (
        <p
          role="alert"
          className="ion-padding"
        >{`Could not read the list: ${String(areas.error)}`}</p>
      )}
      {areas.state === 'ready' && areas.value.length === 0 && (
        <div className="ion-padding">
          <p>{`Nothing here yet. Start with the places on the site: add an ${label}.`}</p>
          <IonButton expand="block" routerLink={newArea}>
            {`New ${label}`}
          </IonButton>
        </div>
      )}
      {areas.state === 'ready' && areas.value.length > 0 && (
        <IonList inset>
          {areas.value.map((area) => (
            <SummaryItem
              key={area.id}
              summary={area}
              link={contentsPath(project.id, FIRST_TAB, area.id)}
            />
          ))}
        </IonList>
      )}
    </PlaceholderPage>
  );
}
