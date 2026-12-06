/**
 * One field change to a record's values, worked out purely: the new values and every path that
 * changed. Setting a field can make a conditional field apply (Network protocol set to Ethernet);
 * that field is then filled from its defaults in the same change (DECISIONS › Ethernet VLAN
 * default).
 *
 * @packageDocumentation
 */
import type { FieldDefinition } from '../fields/field-definition.ts';
import { emptyValueOf } from '../fields/field-type-registry.ts';
import { conditionMet, valueAtPath } from './conditions.ts';
import { walkFields } from './field-tree.ts';

type Values = Readonly<Record<string, unknown>>;

/** One path whose value changed. `undefined` means no value. */
export interface PathChange {
  readonly path: string;
  readonly before: unknown;
  readonly after: unknown;
}

/** The outcome of a field change: the new values, and every path that changed, in order. */
export interface FieldChange {
  readonly values: Values;
  readonly changes: readonly PathChange[];
}

function isPlainObject(value: unknown): value is Values {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Whether two plain data values (JSON-like) are equal, deeply; object key order is ignored. */
export function sameValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, index) => sameValue(item, b[index]));
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const keys = Object.keys(a);
    return (
      keys.length === Object.keys(b).length &&
      keys.every((key) => Object.hasOwn(b, key) && sameValue(a[key], b[key]))
    );
  }
  return false;
}

/**
 * `values` with `value` at `path` (such as `input.voltage`), copying only the objects on the way;
 * `undefined` removes the key. A missing or non-object step on the way becomes an empty object.
 */
export function withValueAt(values: Values, path: string, value: unknown): Values {
  const [key = '', ...rest] = path.split('.');
  if (rest.length === 0) {
    if (value !== undefined) return { ...values, [key]: value };
    return Object.fromEntries(Object.entries(values).filter(([name]) => name !== key));
  }
  const inner = values[key];
  return {
    ...values,
    [key]: withValueAt(isPlainObject(inner) ? inner : {}, rest.join('.'), value),
  };
}

/**
 * Sets `path` to `value` in `values` (fields described by `fields`) and fills from its defaults
 * every conditional field that this change makes apply and that holds no value yet. Setting a
 * path to the value it already holds changes nothing.
 */
export function applyFieldChange(
  fields: readonly FieldDefinition[],
  values: Values,
  path: string,
  value: unknown,
): FieldChange {
  const before = valueAtPath(values, path);
  if (sameValue(before, value)) return { values, changes: [] };
  let next = withValueAt(values, path, value);
  const changes: PathChange[] = [{ path, before, after: value }];
  walkFields(fields, (fieldPath, field) => {
    if (field.when === undefined) return;
    if (conditionMet(field.when, values) || !conditionMet(field.when, next)) return;
    if (valueAtPath(next, fieldPath) !== undefined) return;
    const filled = emptyValueOf(field);
    if (filled === undefined || (isPlainObject(filled) && Object.keys(filled).length === 0)) return;
    next = withValueAt(next, fieldPath, filled);
    changes.push({ path: fieldPath, before: undefined, after: filled });
  });
  return { values: next, changes };
}
