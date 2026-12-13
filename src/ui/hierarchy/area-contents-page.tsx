/**
 * The records placed in one Area (Phase 5 A6), grouped by class in the app's navigation order, with
 * the Area's own record first. Interim, until the Phase 6 tree.
 *
 * @packageDocumentation
 */
import {
  IonBackButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonItem,
  IonLabel,
  IonList,
  IonListHeader,
  IonTitle,
  IonToolbar,
} from '@ionic/react';
import { useCallback } from 'react';
import { useParams } from 'react-router-dom';
import { CLASSES, NAVIGATION, recordKeys, recordValues } from '../../domain/index.ts';
import type { SummaryRow } from '../../persistence/database.ts';
import { useApp } from '../app-context.tsx';
import { SummaryItem } from '../lists/summary-item.tsx';
import { useProject } from '../projects/project-context.tsx';
import { FIRST_TAB, recordPath, tabPath } from '../routes.ts';
import { useLoad } from '../use-load.ts';

/** One class's records in the Area. */
export interface ClassGroup {
  readonly classId: string;
  readonly label: string;
  readonly rows: readonly SummaryRow[];
}

/**
 * `rows` grouped by class: classes in navigation order, then any others by label; each group
 * keeps the rows' order. Labels are the lists' plural names where the class has a list.
 */
export function groupByClass(rows: readonly SummaryRow[]): ClassGroup[] {
  const order = NAVIGATION.map((entry) => entry.classId);
  const rank = (classId: string) => {
    const at = order.indexOf(classId);
    return at === -1 ? order.length : at;
  };
  const label = (classId: string) =>
    NAVIGATION.find((entry) => entry.classId === classId)?.label ??
    CLASSES.get(classId)?.label ??
    classId;
  const groups = new Map<string, SummaryRow[]>();
  for (const row of rows) groups.set(row.classId, [...(groups.get(row.classId) ?? []), row]);
  return [...groups]
    .map(([classId, members]) => ({ classId, label: label(classId), rows: members }))
    .sort((a, b) => rank(a.classId) - rank(b.classId) || a.label.localeCompare(b.label));
}

/** The page of one Area's records. */
export function AreaContentsPage() {
  const { repository } = useApp();
  const project = useProject();
  const { recordId = '' } = useParams();
  const read = useCallback(async () => {
    const [area, rows] = await Promise.all([
      repository.get(recordId),
      repository.summariesInArea(project.id, recordId),
    ]);
    return { name: area === undefined ? '' : recordKeys(recordValues(area)).name, rows };
  }, [repository, project.id, recordId]);
  const contents = useLoad(read);
  const name = contents.state === 'ready' ? contents.value.name : '';
  return (
    <div className="ion-page">
      <IonHeader>
        <IonToolbar>
          <IonButtons slot="start">
            <IonBackButton defaultHref={tabPath(project.id, FIRST_TAB)} />
          </IonButtons>
          <IonTitle>{name}</IonTitle>
        </IonToolbar>
      </IonHeader>
      <IonContent>
        {contents.state === 'failed' && (
          <p role="alert" className="ion-padding">
            {`Could not read this Area: ${String(contents.error)}`}
          </p>
        )}
        {contents.state === 'ready' && (
          <>
            <IonList inset>
              <IonItem routerLink={recordPath(project.id, FIRST_TAB, recordId)} detail>
                <IonLabel>Details</IonLabel>
              </IonItem>
            </IonList>
            {contents.value.rows.length === 0 && (
              <p className="ion-padding">Nothing is placed here yet.</p>
            )}
            {groupByClass(contents.value.rows).map((group) => (
              <IonList inset key={group.classId}>
                <IonListHeader>
                  <IonLabel>{group.label}</IonLabel>
                </IonListHeader>
                {group.rows.map((row) => (
                  <SummaryItem
                    key={row.id}
                    summary={row}
                    link={recordPath(project.id, FIRST_TAB, row.id)}
                  />
                ))}
              </IonList>
            ))}
          </>
        )}
      </IonContent>
    </div>
  );
}
