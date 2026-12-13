/**
 * The `children` renderer (Phase 5 B6): the records a record owns, such as a Controller's Cards.
 * Each is listed from its summary and opens in the current tab. Add starts a draft of the child
 * class that is saved into this field (`repository.saveChild`, one undo step); the draft's screen
 * is the new-record route with the parent in its query. Remove goes through the delete rules
 * (DECISIONS › Delete rules): what links to the child blocks it and is named; otherwise it is
 * deleted after a confirmation, with its own children, and taken off this list in the same step.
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
  useIonAlert,
} from '@ionic/react';
import { useCallback } from 'react';
import { CLASSES, findField, type ChildrenField } from '../../domain/index.ts';
import type { SummaryRow } from '../../persistence/database.ts';
import type { Reference } from '../../persistence/links.ts';
import { useApp } from '../app-context.tsx';
import { useCurrentTab } from '../current-tab.tsx';
import { SummaryItem } from '../lists/summary-item.tsx';
import { useProject } from '../projects/project-context.tsx';
import { newChildPath, recordPath } from '../routes.ts';
import { useLoad } from '../use-load.ts';
import type { FieldProps } from './field-props.ts';
import { linkedIdsOf } from './reference-field.tsx';
import { FieldIssues, labelOf } from './simple-fields.tsx';

/** What a record shows as when it has no name. */
const UNNAMED = 'Unnamed';

/** A link that blocks a delete, as a line: `SW1 › Switch ports`. */
export function blockerText(reference: Reference): string {
  const fields = CLASSES.get(reference.classId)?.fields ?? [];
  const label = findField(fields, reference.fromPath)?.label ?? reference.fromPath;
  return `${reference.recordName === '' ? UNNAMED : reference.recordName} › ${label}`;
}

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
  const [alert] = useIonAlert();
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
    const name = child.name === '' ? UNNAMED : child.name;
    const preview = await repository.links.deletePreview(child.id);
    if (preview.blockers.length > 0) {
      await alert({
        header: `“${name}” cannot be deleted yet`,
        message: `Linked from:\n${preview.blockers.map(blockerText).join('\n')}\nRemove those links first.`,
        buttons: ['OK'],
      });
      return;
    }
    const others = preview.deleted.length - 1;
    await alert({
      header: `Delete “${name}”?`,
      message:
        others > 0
          ? `Its ${String(others)} record${others === 1 ? '' : 's'} inside go with it. Undo brings them back.`
          : 'Undo brings it back.',
      buttons: [
        { text: 'Cancel', role: 'cancel' },
        {
          text: 'Delete',
          role: 'destructive',
          handler: () => {
            void repository.delete(child.id, { withChildren: true }).then(() => {
              children.reload();
              onStoredChange?.();
            });
          },
        },
      ],
    });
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
