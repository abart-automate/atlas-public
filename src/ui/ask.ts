/**
 * Asking the user a question with an Ionic alert and awaiting the answer: used by the delete flow
 * and the list filters' pickers.
 *
 * @packageDocumentation
 */
import { type AlertButton, type AlertOptions, type useIonAlert } from '@ionic/react';

/** The `present` function of `useIonAlert`. */
export type PresentAlert = ReturnType<typeof useIonAlert>[0];

/**
 * Shows an alert whose buttons each answer with their `role`, and resolves with the answer and
 * the chosen radio value; a dismissal without a choice answers `undefined`.
 */
export function ask(
  present: PresentAlert,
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
export const CANCEL = { text: 'Cancel', role: 'cancel' } as const;
