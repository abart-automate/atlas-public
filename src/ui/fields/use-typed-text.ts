/**
 * Typing in a text field without committing every keystroke (DECISIONS › Phase 5 planning): the
 * text is kept locally and committed when the field loses focus, or after a pause in typing.
 *
 * @packageDocumentation
 */
import { useCallback, useEffect, useRef, useState } from 'react';

/** Milliseconds without typing after which the text is committed. */
export const COMMIT_PAUSE_MS = 1000;

/** The local text, and what the input calls. */
export interface TypedText {
  readonly text: string;
  /** For each keystroke: keeps the text and restarts the pause. */
  readonly type: (text: string) => void;
  /** For losing focus: commits now if the text changed. */
  readonly flush: () => void;
}

/**
 * Keeps `stored` (the committed text) in a local copy while the user types, and calls `commit`
 * with the new text on {@link TypedText.flush} or after {@link COMMIT_PAUSE_MS} without typing. A
 * new `stored` value (an undo, another screen) replaces the local text unless typing is under way.
 * Pending text is committed if the field goes away.
 */
export function useTypedText(
  stored: string,
  commit: (text: string) => void,
  pause: number = COMMIT_PAUSE_MS,
): TypedText {
  const [text, setText] = useState(stored);
  const pending = useRef<string | undefined>(undefined);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const commitRef = useRef(commit);
  const storedRef = useRef(stored);
  useEffect(() => {
    commitRef.current = commit;
  }, [commit]);

  const flush = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = undefined;
    const value = pending.current;
    pending.current = undefined;
    if (value !== undefined && value !== storedRef.current) commitRef.current(value);
  }, []);

  // A stored value that changed elsewhere shows, unless the user is typing.
  const [shown, setShown] = useState(stored);
  if (stored !== shown) {
    setShown(stored);
    if (pending.current === undefined) setText(stored);
  }
  useEffect(() => {
    storedRef.current = stored;
  }, [stored]);

  const type = useCallback(
    (next: string) => {
      setText(next);
      pending.current = next;
      clearTimeout(timer.current);
      timer.current = setTimeout(flush, pause);
    },
    [flush, pause],
  );

  useEffect(() => flush, [flush]);
  return { text, type, flush };
}
