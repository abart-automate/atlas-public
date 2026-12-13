/**
 * A class's list (Phase 5 C1; DECISIONS › Lists): its records from the summaries in natural A–Z
 * order, read a page at a time as the list scrolls, each as a summary card (DECISIONS › List
 * cards; `list-card.tsx`), narrowed by the filter chips above them (DECISIONS › List filters;
 * `filter-bar.tsx`). Tapping a card opens the record; "+" starts a new one. A class tab shows it as
 * its root; More opens it as a drill-in.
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
} from '@ionic/react';
import { add } from 'ionicons/icons';
import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { useParams } from 'react-router-dom';
import { CLASSES, NAVIGATION } from '../../domain/index.ts';
import { useApp } from '../app-context.tsx';
import { useCurrentTab } from '../current-tab.tsx';
import { PlaceholderPage } from '../placeholder-page.tsx';
import { ProjectButton, useProject } from '../projects/project-context.tsx';
import { newRecordPath, recordPath, tabPath } from '../routes.ts';
import { useLoad } from '../use-load.ts';
import { FilterBar, type ChosenFilters } from './filter-bar.tsx';
import { ListCardItem } from './list-card.tsx';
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

/** The list page of one class. */
export function ClassListPage({ classId: given, root = false }: ClassListPageProps) {
  const { repository } = useApp();
  const project = useProject();
  const tab = useCurrentTab();
  const params = useParams();
  const classId = given ?? params['classId'] ?? '';
  const [chosen, setChosen] = useState<ChosenFilters>({});
  const filters = useMemo(() => Object.values(chosen).map((c) => c.filter), [chosen]);
  const pages = useSummaryPages(repository, project.id, classId, filters);
  const readDefinition = useCallback(
    async () => (await repository.settings.effectiveDefinition(classId)).definition,
    [repository, classId],
  );
  const effective = useLoad(readDefinition);
  const definition = effective.state === 'ready' ? effective.value : CLASSES.get(classId);
  const { plural, one } = listNames(classId);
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
      {definition !== undefined && (filters.length > 0 || pages.rows.length > 0) && (
        <FilterBar definition={definition} chosen={chosen} onChange={setChosen} />
      )}
      {pages.state === 'ready' && pages.rows.length === 0 && filters.length > 0 && (
        <p className="ion-padding">{`No ${plural} match these filters.`}</p>
      )}
      {pages.state === 'ready' && pages.rows.length === 0 && filters.length === 0 && (
        <div className="ion-padding">
          <p>{`No ${plural} yet.`}</p>
          <IonButton expand="block" routerLink={newOne}>
            {`New ${one}`}
          </IonButton>
        </div>
      )}
      {pages.rows.map((row) => {
        const facts = pages.facts.get(row.id);
        return (
          <ListCardItem
            key={row.id}
            summary={row}
            link={recordPath(project.id, tab, row.id)}
            {...(facts === undefined ? {} : { facts })}
          />
        );
      })}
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
