/**
 * The row editor shared by every field that holds rows (Phase 5 B4): tables and ports. Rows are
 * listed with a summary line; a tap opens the row in a sheet where its cells are edited; Add
 * appends a row with a new stable ID and opens it; Reorder drags rows; a swipe (or Delete in the
 * sheet) removes one. Each of these is one commit of the whole list (DECISIONS › Phase 5
 * planning: row add or remove commits at once), so Undo in the toolbar (B8) takes it back.
 *
 * @packageDocumentation
 */
import {
  IonButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonItem,
  IonItemOption,
  IonItemOptions,
  IonItemSliding,
  IonLabel,
  IonList,
  IonModal,
  IonNote,
  IonReorder,
  IonReorderGroup,
  IonTitle,
  IonToolbar,
  type ItemReorderEventDetail,
} from '@ionic/react';
import { useState, type ReactNode } from 'react';
import { useApp } from '../app-context.tsx';
import { FieldIssues, labelOf } from './simple-fields.tsx';
import { useLatestValue } from './use-latest-value.ts';

/** A row with a stable ID. */
export interface Row {
  readonly id: string;
}

/** The two lines a row shows in the list. */
export interface RowSummary {
  readonly title: string;
  readonly detail?: string;
}

/** Changes the row being edited, from its latest committed version. */
export type RowUpdate<R extends Row> = (change: (row: R) => R) => void;

/** Props of {@link RowList}. */
export interface RowListProps<R extends Row> {
  readonly field: { readonly label: string; readonly required: boolean };
  readonly rows: readonly R[];
  readonly errors: readonly string[];
  readonly warnings: readonly string[];
  readonly readOnly: boolean;
  /** Whether another row may be added (a field's `maxCount`). */
  readonly canAdd: boolean;
  /** A new, empty row with ID `id`. */
  readonly newRow: (id: string) => R;
  readonly summary: (row: R, index: number) => RowSummary;
  /** Whether the row at `index` has issues, so the list marks it. */
  readonly rowHasIssues: (index: number) => boolean;
  /** Commits the whole new list. */
  readonly onRowsChange: (rows: readonly R[]) => void;
  /** The row's cells in its sheet; `update` commits a change to it. */
  readonly editor: (row: R, index: number, update: RowUpdate<R>) => ReactNode;
}

/** `rows` with the row at `from` moved to `to`. */
export function moveRow<R>(rows: readonly R[], from: number, to: number): R[] {
  const moved = [...rows];
  const [row] = moved.splice(from, 1);
  if (row !== undefined) moved.splice(to, 0, row);
  return moved;
}

/** A list of rows with add, edit, reorder and remove. */
export function RowList<R extends Row>({
  field,
  rows,
  errors,
  warnings,
  readOnly,
  canAdd,
  newRow,
  summary,
  rowHasIssues,
  onRowsChange,
  editor,
}: RowListProps<R>) {
  const { session } = useApp();
  const latest = useLatestValue(rows);
  const [openId, setOpenId] = useState<string | undefined>(undefined);
  const [reordering, setReordering] = useState(false);

  const commit = (next: readonly R[]) => {
    latest.set(next);
    onRowsChange(next);
  };
  const add = () => {
    const row = newRow(session.newId());
    commit([...latest.get(), row]);
    setOpenId(row.id);
  };
  const remove = (id: string) => {
    commit(latest.get().filter((row) => row.id !== id));
    if (openId === id) setOpenId(undefined);
  };
  const update =
    (id: string): RowUpdate<R> =>
    (change) => {
      commit(latest.get().map((row) => (row.id === id ? change(row) : row)));
    };
  const reorder = (event: CustomEvent<ItemReorderEventDetail>) => {
    const { from, to } = event.detail;
    event.detail.complete();
    commit(moveRow(latest.get(), from, to));
  };

  const openIndex = rows.findIndex((row) => row.id === openId);
  const open = rows[openIndex];
  const editable = !readOnly;

  return (
    <>
      <IonItem lines="none">
        <IonLabel>
          <p>{labelOf(field)}</p>
        </IonLabel>
        {editable && rows.length > 1 && (
          <IonButton
            slot="end"
            fill="clear"
            onClick={() => {
              setReordering(!reordering);
            }}
          >
            {reordering ? 'Done' : 'Reorder'}
          </IonButton>
        )}
        {editable && canAdd && !reordering && (
          <IonButton slot="end" fill="clear" onClick={add}>
            Add
          </IonButton>
        )}
      </IonItem>
      <IonReorderGroup disabled={!reordering} onIonItemReorder={reorder}>
        {rows.map((row, index) => {
          const { title, detail } = summary(row, index);
          return (
            <IonItemSliding key={row.id} disabled={!editable || reordering}>
              <IonItem
                button={!reordering}
                detail={!reordering}
                onClick={() => {
                  if (!reordering) setOpenId(row.id);
                }}
              >
                <IonLabel>
                  <h3>{title}</h3>
                  {detail !== undefined && detail !== '' && <p>{detail}</p>}
                </IonLabel>
                {rowHasIssues(index) && (
                  <IonNote slot="end" color="warning">
                    Check
                  </IonNote>
                )}
                <IonReorder slot="end" />
              </IonItem>
              {editable && (
                <IonItemOptions side="end">
                  <IonItemOption
                    color="danger"
                    onClick={() => {
                      remove(row.id);
                    }}
                  >
                    Delete
                  </IonItemOption>
                </IonItemOptions>
              )}
            </IonItemSliding>
          );
        })}
      </IonReorderGroup>
      {rows.length === 0 && (
        <IonItem>
          <IonLabel color="medium">None yet</IonLabel>
        </IonItem>
      )}
      <FieldIssues errors={errors} warnings={warnings} />
      <IonModal
        isOpen={open !== undefined}
        onDidDismiss={() => {
          setOpenId(undefined);
        }}
      >
        {open !== undefined && (
          <>
            <IonHeader>
              <IonToolbar>
                {editable && (
                  <IonButtons slot="start">
                    <IonButton
                      color="danger"
                      onClick={() => {
                        remove(open.id);
                      }}
                    >
                      Delete
                    </IonButton>
                  </IonButtons>
                )}
                <IonTitle>{summary(open, openIndex).title}</IonTitle>
                <IonButtons slot="end">
                  <IonButton
                    strong
                    onClick={() => {
                      setOpenId(undefined);
                    }}
                  >
                    Done
                  </IonButton>
                </IonButtons>
              </IonToolbar>
            </IonHeader>
            <IonContent>
              <IonList>{editor(open, openIndex, update(open.id))}</IonList>
            </IonContent>
          </>
        )}
      </IonModal>
    </>
  );
}
