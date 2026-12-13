/**
 * A class's list (Phase 5 C1; DECISIONS › Lists): its records from the summaries in natural A–Z
 * order, read a page at a time as the list scrolls, each with its thumbnail, name, Panel and
 * completion. Tapping a row opens the record; "+" starts a new one. A class tab shows it as its
 * root; More opens it as a drill-in.
 *
 * @packageDocumentation
 */
import {
  IonBackButton,
  IonButton,
  IonButtons,
  IonIcon,
  IonInfiniteScroll,
  IonInfiniteScrollContent,
  IonList,
} from '@ionic/react';
import { add } from 'ionicons/icons';
import type { ReactNode } from 'react';
import { useParams } from 'react-router-dom';
import { CLASSES, NAVIGATION, RECORD_KEY_FIELDS } from '../../domain/index.ts';
import type { SummaryRow } from '../../persistence/database.ts';
import { useApp } from '../app-context.tsx';
import { useCurrentTab } from '../current-tab.tsx';
import { PlaceholderPage } from '../placeholder-page.tsx';
import { ProjectButton, useProject } from '../projects/project-context.tsx';
import { newRecordPath, recordPath, tabPath } from '../routes.ts';
import { SummaryItem } from './summary-item.tsx';
import { useSummaryPages } from './use-summary-pages.ts';

/** Props of {@link ClassListPage}. */
export interface ClassListPageProps {
  /** The class listed; else the route's `classId`. */
  readonly classId?: string;
  /** A tab's root (with the project button) rather than a drill-in (with a back button). */
  readonly root?: boolean;
}

/** The names a class's list shows: plural for the title, singular for "New …". */
export function listNames(classId: string): { readonly plural: string; readonly one: string } {
  const one = CLASSES.get(classId)?.label ?? classId;
  return { plural: NAVIGATION.find((e) => e.classId === classId)?.label ?? one, one };
}

/**
 * The second line of `row`: its Panel's label and name (the default Panel column), when it sits
 * in a Panel whose name is known.
 */
export function panelNote(
  row: SummaryRow,
  panelLabel: string,
  panelNames: ReadonlyMap<string, string>,
): string | undefined {
  const name = row.panelId === undefined ? undefined : panelNames.get(row.panelId);
  return name === undefined ? undefined : `${panelLabel}: ${name === '' ? 'Unnamed' : name}`;
}

/** The list page of one class. */
export function ClassListPage({ classId: given, root = false }: ClassListPageProps) {
  const { repository } = useApp();
  const project = useProject();
  const tab = useCurrentTab();
  const params = useParams();
  const classId = given ?? params['classId'] ?? '';
  const pages = useSummaryPages(repository, project.id, classId);
  const { plural, one } = listNames(classId);
  const panelLabel =
    CLASSES.get(classId)?.fields.find((field) => field.id === RECORD_KEY_FIELDS.panel)?.label ?? '';
  const newOne = newRecordPath(project.id, tab, classId);
  const start: ReactNode = root ? (
    <ProjectButton />
  ) : (
    <IonButtons slot="start">
      <IonBackButton defaultHref={tabPath(project.id, tab)} />
    </IonButtons>
  );
  return (
    <PlaceholderPage
      title={plural}
      start={start}
      end={
        <IonButtons slot="end">
          <IonButton routerLink={newOne} aria-label={`New ${one}`}>
            <IonIcon slot="icon-only" icon={add} />
          </IonButton>
        </IonButtons>
      }
    >
      {pages.state === 'failed' && (
        <p
          role="alert"
          className="ion-padding"
        >{`Could not read the list: ${String(pages.error)}`}</p>
      )}
      {pages.state === 'ready' && pages.rows.length === 0 && (
        <div className="ion-padding">
          <p>{`No ${plural} yet.`}</p>
          <IonButton expand="block" routerLink={newOne}>
            {`New ${one}`}
          </IonButton>
        </div>
      )}
      {pages.rows.length > 0 && (
        <IonList inset>
          {pages.rows.map((row) => {
            const note = panelNote(row, panelLabel, pages.panelNames);
            return (
              <SummaryItem
                key={row.id}
                summary={row}
                link={recordPath(project.id, tab, row.id)}
                {...(note === undefined ? {} : { note })}
              />
            );
          })}
        </IonList>
      )}
      <IonInfiniteScroll
        disabled={pages.done || pages.state !== 'ready'}
        onIonInfinite={(event) => {
          void pages.more().finally(() => event.target.complete());
        }}
      >
        <IonInfiniteScrollContent />
      </IonInfiniteScroll>
    </PlaceholderPage>
  );
}
