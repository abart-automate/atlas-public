/**
 * The "Update available" prompt's state. A new version of the app is installed in the
 * background and waits; the prompt offers to reload into it. Reloading discards whatever is on
 * screen, so the prompt is held back while the user is editing and shown once they stop.
 *
 * This module holds the state only; the UI layer renders it.
 *
 * @packageDocumentation
 */

/** Switches the page to the waiting version; normally reloads the page. */
export type ApplyUpdate = () => Promise<void>;

/** Called whenever {@link UpdatePrompt.isVisible} may have changed. */
export type UpdatePromptListener = () => void;

/**
 * State and actions of the "Update available" prompt. Members are plain functions that do not use
 * `this`, so they can be passed around unbound (e.g. to React's `useSyncExternalStore`).
 */
export interface UpdatePrompt {
  /**
   * Records that a new version is waiting. `apply` is what {@link UpdatePrompt.accept} runs.
   * A second call replaces the first and shows the prompt again even if it was dismissed.
   */
  readonly updateReady: (apply: ApplyUpdate) => void;
  /** Marks whether an edit is in progress; while it is, the prompt stays hidden. */
  readonly setEditing: (editing: boolean) => void;
  /** Whether the prompt should be on screen now. */
  readonly isVisible: () => boolean;
  /** Applies the waiting update. Does nothing unless the prompt is visible. */
  readonly accept: () => Promise<void>;
  /** Hides the prompt until the next update is ready; the update installs on the next launch. */
  readonly dismiss: () => void;
  /** Calls `listener` on every change. Returns a function that unsubscribes it. */
  readonly subscribe: (listener: UpdatePromptListener) => () => void;
}

/** Creates an independent prompt state. The app uses {@link updatePrompt}; tests make their own. */
export function createUpdatePrompt(): UpdatePrompt {
  let apply: ApplyUpdate | undefined;
  let editing = false;
  let dismissed = false;
  const listeners = new Set<UpdatePromptListener>();

  const isVisible = (): boolean => apply !== undefined && !editing && !dismissed;

  /** Runs `change`, then notifies listeners if visibility changed. */
  const update = (change: () => void): void => {
    const before = isVisible();
    change();
    if (isVisible() !== before) {
      for (const listener of [...listeners]) listener();
    }
  };

  return {
    updateReady(next) {
      update(() => {
        apply = next;
        dismissed = false;
      });
    },
    setEditing(next) {
      update(() => {
        editing = next;
      });
    },
    isVisible,
    async accept() {
      if (apply === undefined || !isVisible()) return;
      await apply();
    },
    dismiss() {
      update(() => {
        dismissed = true;
      });
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/** The app's single update prompt, fed by the service worker registration. */
export const updatePrompt: UpdatePrompt = createUpdatePrompt();
