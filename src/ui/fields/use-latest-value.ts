/**
 * The latest value of a field for its change handlers. A field that builds a new value from its
 * current one (a group's nested field, a table row) may commit twice before the form re-renders
 * (one input on blur, another after its pause); each commit must build on the one before, not on
 * the stale prop.
 *
 * @packageDocumentation
 */
import { useEffect, useRef, useState } from 'react';

/** Read and replace the latest value; only for handlers, never during render. */
export interface LatestValue<T> {
  readonly get: () => T;
  /** Records a value just committed, until the form shows it. */
  readonly set: (value: T) => void;
}

/** Tracks `value` (the prop) and the values committed since it was given. */
export function useLatestValue<T>(value: T): LatestValue<T> {
  const latest = useRef(value);
  useEffect(() => {
    latest.current = value;
  }, [value]);
  const [access] = useState<LatestValue<T>>(() => ({
    get: () => latest.current,
    set: (next) => {
      latest.current = next;
    },
  }));
  return access;
}
