/**
 * Deleting a record through the delete rules (Phase 5 B9; DECISIONS › Delete rules, Reassign and
 * delete API), shared by the record's form and a children list. The preview comes first:
 *
 * - Links from records that stay block the delete. They are named (`SW1 › Switch ports`), and the
 *   user may move them to another record of the same class (when they all link to this record)
 *   or clear them, then go on; or stop.
 * - Otherwise a confirmation says how many records inside go with it, and the record is deleted
 *   with its children in one undo step.
 *
 * @packageDocumentation
 */
import { useIonAlert, type AlertButton, type AlertInput, type AlertOptions } from '@ionic/react';
import { useCallback } from 'react';
import { CLASSES, findField } from '../../domain/index.ts';
import type { Reference } from '../../persistence/links.ts';
import { useApp } from '../app-context.tsx';
import { useProject } from '../projects/project-context.tsx';

/** What a record shows as when it has no name. */
export const UNNAMED = 'Unnamed';

/** A link that blocks a delete, as a line: `SW1 › Switch ports`. */
export function blockerText(reference: Reference): string {
  const fields = CLASSES.get(reference.classId)?.fields ?? [];
  const label = findField(fields, reference.fromPath)?.label ?? reference.fromPath;
  return `${reference.recordName === '' ? UNNAMED : reference.recordName} › ${label}`;
}

/** The record to delete, as its screen or list knows it. */
export interface RecordToDelete {
  readonly id: string;
  readonly classId: string;
  readonly name: string;
}

type Present = ReturnType<typeof useIonAlert>[0];

/**
 * Shows an alert whose buttons each answer with their `role`, and resolves with the answer and
 * the chosen radio value; a dismissal without a choice answers `undefined`.
 */
function ask(
  present: Present,
  options: Omit<AlertOptions, 'buttons'> & {
    readonly buttons: readonly { readonly text: string; readonly role: string }[];
  },
): Promise<{ readonly role: string; readonly value: unknown } | undefined> {
  return new Promise((resolve) => {
    const buttons: AlertButton[] = options.buttons.map(({ text, role }) => ({
      text,
      role,
      handler: (value: unknown) => {
        resolve(role === 'cancel' ? undefined : { role, value });
      },
    }));
    void present({
      ...options,
      buttons,
      onDidDismiss: () => {
        resolve(undefined);
      },
    });
  });
}

/** The cancel button of every question. */
const CANCEL = { text: 'Cancel', role: 'cancel' } as const;

/**
 * A function that deletes a record through the delete rules, asking the user as it goes. It
 * resolves `true` once the record is deleted, `false` when the user stopped or it could not be.
 */
export function useDeleteRecord(): (record: RecordToDelete) => Promise<boolean> {
  const { repository } = useApp();
  const project = useProject();
  const [present] = useIonAlert();

  return useCallback(
    async (record: RecordToDelete): Promise<boolean> => {
      const name = record.name === '' ? UNNAMED : record.name;
      const classLabel = CLASSES.get(record.classId)?.label ?? record.classId;
      let preview = await repository.links.deletePreview(record.id);

      if (preview.blockers.length > 0) {
        // Moving links needs them all on this record: a child's links have no record to go to.
        const ownOnly = preview.blockers.every((ref) => ref.toRecordId === record.id);
        const candidates = ownOnly
          ? (await repository.linkOptions(project.id, { target: record.classId }, {})).filter(
              (option) => option.id !== record.id,
            )
          : [];
        const choice = await ask(present, {
          header: `“${name}” is linked from other records`,
          message: `${preview.blockers.map(blockerText).join('\n')}\nMove or clear these links before deleting it.`,
          buttons: [
            ...(candidates.length > 0
              ? [{ text: `Move to another ${classLabel}`, role: 'move' }]
              : []),
            { text: 'Clear the links', role: 'clear' },
            CANCEL,
          ],
        });
        if (choice === undefined) return false;

        // Where the links go: another record, or nowhere (cleared).
        let to: string | undefined;
        if (choice.role === 'move') {
          const inputs: AlertInput[] = candidates.map((option, index) => ({
            type: 'radio',
            label: option.name === '' ? UNNAMED : option.name,
            value: option.id,
            checked: index === 0,
          }));
          const picked = await ask(present, {
            header: `Move the links to`,
            inputs,
            buttons: [CANCEL, { text: 'Move', role: 'confirm' }],
          });
          if (picked === undefined || typeof picked.value !== 'string') return false;
          to = picked.value;
        }

        const blocked = [...new Set(preview.blockers.map((ref) => ref.toRecordId))];
        for (const id of blocked) {
          const result = await repository.reassign(id, to);
          if (!result.ok) {
            await present({
              header: 'The links could not be changed',
              message: result.errors.map((issue) => issue.message).join('\n'),
              buttons: ['OK'],
            });
            return false;
          }
        }
        preview = await repository.links.deletePreview(record.id);
      }

      const others = preview.deleted.length - 1;
      const confirmed = await ask(present, {
        header: `Delete “${name}”?`,
        message:
          others > 0
            ? `Its ${String(others)} record${others === 1 ? '' : 's'} inside go with it. Undo brings them back.`
            : 'Undo brings it back.',
        buttons: [CANCEL, { text: 'Delete', role: 'destructive' }],
      });
      if (confirmed === undefined) return false;
      const deleted = await repository.delete(record.id, { withChildren: true });
      if (!deleted.ok) {
        await present({
          header: `“${name}” could not be deleted`,
          message: deleted.preview.blockers.map(blockerText).join('\n'),
          buttons: ['OK'],
        });
      }
      return deleted.ok;
    },
    [repository, project.id, present],
  );
}
