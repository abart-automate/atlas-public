/**
 * Loading data into a screen: runs an async read, keeps its result, and reloads when asked or each
 * time an Ionic page comes back into view (pages stay mounted in the stack, so data read once
 * would go stale after an edit elsewhere).
 *
 * @packageDocumentation
 */
import { useIonViewWillEnter } from '@ionic/react';
import { useCallback, useEffect, useRef, useState } from 'react';

/** The state of a read. */
export type Loaded<T> =
  | { readonly state: 'loading' }
  | { readonly state: 'ready'; readonly value: T }
  | { readonly state: 'failed'; readonly error: unknown };

/**
 * Runs `read` now, again whenever it changes (pass one made with `useCallback`), each time the page
 * enters view, and on `reload`. A result that arrives after a newer read started is dropped.
 */
export function useLoad<T>(read: () => Promise<T>): Loaded<T> & { readonly reload: () => void } {
  const [loaded, setLoaded] = useState<Loaded<T>>({ state: 'loading' });
  const latest = useRef(0);
  const reload = useCallback(() => {
    const ticket = ++latest.current;
    read().then(
      (value) => {
        if (ticket === latest.current) setLoaded({ state: 'ready', value });
      },
      (error: unknown) => {
        if (ticket === latest.current) setLoaded({ state: 'failed', error });
      },
    );
  }, [read]);
  useEffect(reload, [reload]);
  useIonViewWillEnter(reload, [reload]);
  return { ...loaded, reload };
}
