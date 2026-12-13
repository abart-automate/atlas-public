/**
 * A stored record (Phase 5 B8). Each change commits at once, as one undo step (DECISIONS › Saving,
 * Phase 5 planning: pickers and toggles at once, text on leaving the field or after a pause);
 * changes are written in the order made. A change with errors is not stored: it stays on screen
 * with its errors until fixed. Undo and Redo in the toolbar step through the project's history
 * (DECISIONS › Undo). On open, `repository.check` gives the warnings that depend on other
 * records, such as a duplicate IP address. Delete (B9) goes through the delete rules
 * (`useDeleteRecord`), then back to where the record was opened from.
 *
 * @packageDocumentation
 */
import {
  IonBackButton,
  IonButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonIcon,
  IonTitle,
  IonToolbar,
  useIonRouter,
  useIonToast,
} from '@ionic/react';
import { arrowRedo, arrowUndo } from 'ionicons/icons';
import { useCallback, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  applyFieldChange,
  recordCompletion,
  recordKeys,
  recordLinks,
  recordValues,
  type Completion,
  type RecordValidation,
} from '../../domain/index.ts';
import type { RecordRow } from '../../persistence/database.ts';
import type {
  HistoryState,
  RecordRepository,
  SaveResult,
} from '../../persistence/record-repository.ts';
import { useApp } from '../app-context.tsx';
import { useCurrentTab } from '../current-tab.tsx';
import { useProject } from '../projects/project-context.tsx';
import { useDeleteRecord } from '../records/use-delete-record.ts';
import { tabPath } from '../routes.ts';
import { useLoad } from '../use-load.ts';
import { FormBody, readFormSetup, type FormSetup } from './form-body.tsx';
import { CompletionNote } from './form-sections.tsx';

/** A stored record as its screen shows it. */
export interface OpenRecord {
  readonly row: RecordRow;
  readonly setup: FormSetup;
  /** Its issues now, against current data. */
  readonly issues: RecordValidation;
  /** The completion of each of its children (a Controller's Cards), by ID. */
  readonly children: ReadonlyMap<string, Completion>;
  readonly history: HistoryState;
}

/**
 * Reads record `recordId` for its screen: the record, its form setup, its issues now, and its
 * children's completion. `undefined` when there is no live record with that ID.
 */
export async function readOpenRecord(
  repository: RecordRepository,
  projectId: string,
  recordId: string,
): Promise<OpenRecord | undefined> {
  const row = await repository.get(recordId);
  if (row === undefined || row.deleted) return undefined;
  const setup = await readFormSetup(repository, projectId, row.classId);
  const childIds = recordLinks(setup.definition, recordValues(row))
    .filter((link) => link.kind === 'children')
    .map((link) => link.toRecordId);
  const [issues, summaries, history] = await Promise.all([
    repository.check(recordId),
    repository.summariesOf(childIds),
    repository.historyState(projectId),
  ]);
  const children = new Map(summaries.map((summary) => [summary.id, summary.completion]));
  return { row, setup, issues, children, history };
}

/** The screen of the route's record. */
export function RecordPage() {
  const { repository } = useApp();
  const project = useProject();
  const tab = useCurrentTab();
  const { recordId = '' } = useParams();
  const read = useCallback(
    () => readOpenRecord(repository, project.id, recordId),
    [repository, project.id, recordId],
  );
  const open = useLoad(read);
  if (open.state === 'ready' && open.value !== undefined) {
    return (
      <div className="ion-page">
        <RecordForm open={open.value} reload={open.reload} />
      </div>
    );
  }
  return (
    <div className="ion-page">
      <IonHeader>
        <IonToolbar>
          <IonButtons slot="start">
            <IonBackButton defaultHref={tabPath(project.id, tab)} />
          </IonButtons>
        </IonToolbar>
      </IonHeader>
      <IonContent>
        {open.state === 'failed' && (
          <p role="alert" className="ion-padding">
            {`Could not read this record: ${String(open.error)}`}
          </p>
        )}
        {open.state === 'ready' && (
          <p className="ion-padding">This record was deleted, or is not on this phone.</p>
        )}
      </IonContent>
    </div>
  );
}

/** What the form shows: the values as changed, and their issues. */
interface Shown {
  /** The read these values started from; a new read starts them again. */
  readonly source: OpenRecord;
  readonly values: Readonly<Record<string, unknown>>;
  readonly issues: RecordValidation;
  readonly history: HistoryState;
  /** When the stored record last changed, to tell a change that wrote nothing. */
  readonly storedAt: string;
}

function shownFrom(open: OpenRecord): Shown {
  return {
    source: open,
    values: recordValues(open.row),
    issues: open.issues,
    history: open.history,
    storedAt: open.row.updatedAt,
  };
}

/** `shown` after an edit's result: what was stored, or the errors that refused it. */
function afterEdit(shown: Shown, result: SaveResult, history: HistoryState, last: boolean): Shown {
  if (!result.ok) {
    return { ...shown, history, issues: { errors: result.errors, warnings: result.warnings } };
  }
  const { record, warnings } = result;
  // A change that wrote nothing reports no warnings; the ones shown still hold.
  const wrote = record.updatedAt !== shown.storedAt;
  return {
    ...shown,
    history,
    storedAt: record.updatedAt,
    issues: wrote ? { errors: [], warnings } : shown.issues,
    // Values from the store only once no later change is waiting, so none flickers back.
    values: last ? recordValues(record) : shown.values,
  };
}

/** The form of a stored record, committing each change. */
function RecordForm({ open, reload }: { readonly open: OpenRecord; readonly reload: () => void }) {
  const { repository } = useApp();
  const project = useProject();
  const tab = useCurrentTab();
  const [toast] = useIonToast();
  const router = useIonRouter();
  const navigate = useNavigate();
  const deleteRecord = useDeleteRecord();
  const { row, setup, children } = open;
  const { definition, unit } = setup;
  const [shown, setShown] = useState(() => shownFrom(open));
  // A new read (after Undo, or on coming back to the screen) replaces what is shown.
  if (shown.source !== open) setShown(shownFrom(open));

  // Changes are written one after another, in the order made.
  const queue = useRef<Promise<void>>(Promise.resolve());
  const pending = useRef(0);

  const onChange = (path: string, value: unknown) => {
    setShown((current) => ({
      ...current,
      values: applyFieldChange(definition.fields, current.values, path, value).values,
    }));
    pending.current += 1;
    queue.current = queue.current.then(async () => {
      try {
        const result = await repository.edit(row.id, path, value);
        const history = await repository.historyState(project.id);
        const last = --pending.current === 0;
        setShown((current) => afterEdit(current, result, history, last));
      } catch (error: unknown) {
        pending.current -= 1;
        void toast({ message: `Could not save the change: ${String(error)}`, duration: 4000 });
      }
    });
  };

  const replay = async (direction: 'undo' | 'redo') => {
    await queue.current;
    const changed =
      direction === 'undo' ? await repository.undo(project.id) : await repository.redo(project.id);
    reload();
    const others = changed.filter((record) => record.id !== row.id);
    if (changed.length > 0 && others.length === changed.length) {
      const names = others.map((record) => recordKeys(recordValues(record)).name).join(', ');
      const verb = direction === 'undo' ? 'Undid' : 'Redid';
      void toast({ message: `${verb} a change to ${names}`, duration: 2500, position: 'top' });
    }
  };

  const completion = recordCompletion(definition, shown.values, {}, (id) => children.get(id));
  const name = recordKeys(shown.values).name;

  const remove = async () => {
    await queue.current;
    const deleted = await deleteRecord({ id: row.id, classId: row.classId, name });
    if (!deleted) {
      // Links may have been moved or cleared before the user stopped: Undo has a new step.
      reload();
      return;
    }
    if (router.canGoBack()) router.goBack();
    else void navigate(tabPath(project.id, tab), { replace: true });
  };
  return (
    <>
      <IonHeader>
        <IonToolbar>
          <IonButtons slot="start">
            <IonBackButton defaultHref={tabPath(project.id, tab)} />
          </IonButtons>
          <IonTitle>{name === '' ? definition.label : name}</IonTitle>
          <IonButtons slot="end">
            <IonButton
              aria-label="Undo"
              disabled={!shown.history.canUndo}
              onClick={() => void replay('undo')}
            >
              <IonIcon slot="icon-only" icon={arrowUndo} aria-hidden="true" />
            </IonButton>
            <IonButton
              aria-label="Redo"
              disabled={!shown.history.canRedo}
              onClick={() => void replay('redo')}
            >
              <IonIcon slot="icon-only" icon={arrowRedo} aria-hidden="true" />
            </IonButton>
          </IonButtons>
        </IonToolbar>
        <IonToolbar>
          <IonTitle size="small">
            <CompletionNote completion={completion} />
          </IonTitle>
        </IonToolbar>
      </IonHeader>
      <IonContent>
        <FormBody
          definition={definition}
          completion={completion}
          fields={{
            values: shown.values,
            issues: shown.issues,
            onChange,
            recordId: row.id,
            draft: false,
            defaultUnit: unit,
            onStoredChange: reload,
          }}
        />
        <div className="ion-padding">
          <IonButton expand="block" color="danger" fill="outline" onClick={() => void remove()}>
            {`Delete ${definition.label}`}
          </IonButton>
        </div>
      </IonContent>
    </>
  );
}
