/**
 * Custom field definitions on import (DECISIONS › Custom field definitions on import): a union.
 * Fields this phone lacks are added; for the same ID and type, this phone's label and help stay,
 * new enum options and table columns are added, and a field retired on either side stays
 * retired. The same ID with a different type (a table column's too) is a conflict, which blocks
 * the import. Pure.
 *
 * @packageDocumentation
 */
import type { UserAttribute } from '../schema/user-attributes.ts';

/** Each class's custom field definitions, in display order. */
export type AttributeSets = Readonly<Record<string, readonly UserAttribute[]>>;

/** One change the union makes to this phone's definitions. */
export interface AttributeChange {
  readonly classId: string;
  readonly attributeId: string;
  readonly change: 'added' | 'options added' | 'columns added' | 'retired';
}

/** A definition both sides hold with different types: the import cannot go ahead. */
export interface AttributeConflict {
  readonly classId: string;
  /** The attribute, or `attribute.column` for a table column. */
  readonly attributeId: string;
  readonly local: string;
  readonly incoming: string;
}

/** The merged definitions, what changed here, and any conflicts. */
export interface MergedAttributes {
  readonly attributes: Record<string, UserAttribute[]>;
  readonly changes: readonly AttributeChange[];
  readonly conflicts: readonly AttributeConflict[];
}

type Option = { readonly value: string; readonly label: string };

/** `mine` with the items of `theirs` whose key it lacks, added at the end. */
function withMissing<T>(mine: readonly T[], theirs: readonly T[], key: (item: T) => string): T[] {
  const have = new Set(mine.map(key));
  return [...mine, ...theirs.filter((item) => !have.has(key(item)))];
}

/** Merges `incoming` into `local` for one attribute of the same ID and type. */
function mergeOne(
  classId: string,
  mine: UserAttribute,
  theirs: UserAttribute,
  changes: AttributeChange[],
  conflicts: AttributeConflict[],
): UserAttribute {
  const attributeId = mine.id;
  let merged: UserAttribute = mine;
  if (merged.type === 'enum' && theirs.type === 'enum') {
    const options = withMissing<Option>(merged.options, theirs.options, (option) => option.value);
    if (options.length > merged.options.length) {
      merged = { ...merged, options };
      changes.push({ classId, attributeId, change: 'options added' });
    }
  }
  if (merged.type === 'table' && theirs.type === 'table') {
    const columns = new Map(merged.columns.map((column) => [column.id, column]));
    for (const column of theirs.columns) {
      const known = columns.get(column.id);
      if (known !== undefined && known.type !== column.type) {
        conflicts.push({
          classId,
          attributeId: `${attributeId}.${column.id}`,
          local: known.type,
          incoming: column.type,
        });
      }
    }
    const added = withMissing(merged.columns, theirs.columns, (column) => column.id);
    if (added.length > merged.columns.length) {
      merged = { ...merged, columns: added };
      changes.push({ classId, attributeId, change: 'columns added' });
    }
  }
  if (theirs.retired === true && merged.retired !== true) {
    merged = { ...merged, retired: true };
    changes.push({ classId, attributeId, change: 'retired' });
  }
  return merged;
}

/** The union of this phone's custom field definitions and an import's. */
export function mergeAttributes(local: AttributeSets, incoming: AttributeSets): MergedAttributes {
  const attributes: Record<string, UserAttribute[]> = {};
  const changes: AttributeChange[] = [];
  const conflicts: AttributeConflict[] = [];
  for (const classId of new Set([...Object.keys(local), ...Object.keys(incoming)])) {
    const merged = [...(local[classId] ?? [])];
    const index = new Map(merged.map((attribute, at) => [attribute.id, at]));
    for (const theirs of incoming[classId] ?? []) {
      const at = index.get(theirs.id);
      const mine = at === undefined ? undefined : merged[at];
      if (at === undefined || mine === undefined) {
        index.set(theirs.id, merged.length);
        merged.push(theirs);
        changes.push({ classId, attributeId: theirs.id, change: 'added' });
      } else if (mine.type !== theirs.type) {
        conflicts.push({
          classId,
          attributeId: theirs.id,
          local: mine.type,
          incoming: theirs.type,
        });
      } else {
        merged[at] = mergeOne(classId, mine, theirs, changes, conflicts);
      }
    }
    attributes[classId] = merged;
  }
  return { attributes, changes, conflicts };
}
