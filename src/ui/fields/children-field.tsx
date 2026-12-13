/**
 * The `children` renderer (Phase 5 B6): the records a record owns, such as a Controller's Cards.
 * Each is listed from its summary and opens in the current tab. Add starts a draft of the child
 * class that is saved into this field (`repository.saveChild`, one undo step); the draft's screen
 * is the new-record route with the parent in its query. Remove goes through the delete rules
 * (`useDeleteRecord`): links to the child are moved or cleared first; then it is deleted after a
 * confirmation, with its own children, and taken off this list in the same step.
 *
 * @packageDocumentation
 */
import {
  IonButton,
  IonItem,
  IonItemOption,
  IonItemOptions,
  IonItemSliding,
  IonLabel,
} from '@ionic/react';
import { useCallback } from 'react';
import { CLASSES, type ChildrenField } from '../../domain/index.ts';
import type { SummaryRow } from '../../persistence/database.ts';
import { useApp } from '../app-context.tsx';
import { useCurrentTab } from '../current-tab.tsx';
import { SummaryItem } from '../lists/summary-item.tsx';
import { useProject } from '../projects/project-context.tsx';
import { useDeleteRecord } from '../records/use-delete-record.ts';
import { newChildPath, recordPath } from '../routes.ts';
import { useLoad } from '../use-load.ts';
import type { FieldProps } from './field-props.ts';
import { linkedIdsOf } from './reference-field.tsx';
import { FieldIssues, labelOf } from './simple-fields.tsx';

/** Child records owned by this record. */
export function ChildrenFieldView({
  field,
  path,
  value,
  errors,
  warnings,
  readOnly,
  recordId,
  draft,
  onStoredChange,
}: FieldProps<ChildrenField>) {
  const { repository } = useApp();
  const project = useProject();
  const tab = useCurrentTab();
  const deleteRecord = useDeleteRecord();
  const ids = linkedIdsOf(value);
  const idsKey = JSON.stringify(ids);
  const readSummaries = useCallback(
    () => repository.summariesOf(JSON.parse(idsKey) as string[]),
    [repository, idsKey],
  );
  const children = useLoad(readSummaries);
  const childLabel = CLASSES.get(field.childClass)?.label ?? field.childClass;
  const editable = readOnly !== true;
  const canAdd = editable && draft !== true && recordId !== undefined;

  const remove = async (child: SummaryRow) => {
    const deleted = await deleteRecord({ id: child.id, classId: child.classId, name: child.name });
    if (!deleted) return;
    children.reload();
    onStoredChange?.();
  };

  const listed = children.state === 'ready' ? children.value : [];
  return (
    <>
      <IonItem lines="none">
        <IonLabel>
          <p>{labelOf(field)}</p>
        </IonLabel>
        {canAdd && (
          <IonButton
            slot="end"
            fill="clear"
            routerLink={newChildPath(project.id, tab, field.childClass, { recordId, path })}
          >
            Add
          </IonButton>
        )}
      </IonItem>
      {listed.map((child) => (
        <IonItemSliding key={child.id} disabled={!editable}>
          <SummaryItem summary={child} link={recordPath(project.id, tab, child.id)} />
          {editable && (
            <IonItemOptions side="end">
              <IonItemOption
                color="danger"
                onClick={() => {
                  void remove(child);
                }}
              >
                Delete
              </IonItemOption>
            </IonItemOptions>
          )}
        </IonItemSliding>
      ))}
      {children.state === 'ready' && listed.length === 0 && (
        <IonItem>
          <IonLabel color="medium">
            {draft === true ? `Save first to add a ${childLabel}` : 'None yet'}
          </IonLabel>
        </IonItem>
      )}
      <FieldIssues errors={errors} warnings={warnings} />
    </>
  );
}
