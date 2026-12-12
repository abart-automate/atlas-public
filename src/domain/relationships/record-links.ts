/**
 * The links a record makes, read from its values: one per record ID in a reference or children
 * field, one per switch port that links to a port, and one per port row on a Network. Links are stored once, on the record that
 * makes them; the other side is found through an index (DECISIONS › Links store).
 *
 * @packageDocumentation
 */
import type { PortLink } from '../fields/field-values.ts';
import { applicableFields, valueAtPath } from '../schema/conditions.ts';
import type { ClassDefinition } from '../schema/define-class.ts';
import { walkFields } from '../schema/field-tree.ts';

/**
 * What made a link: a reference field, a children field, a switch port, or a port row's Network
 * (DECISIONS › Port networks).
 */
export type LinkKind = 'reference' | 'children' | 'switchPort' | 'portNetwork';

/** One link from a record to another record (and, for a switch port, to one of its ports). */
export interface RecordLink {
  readonly kind: LinkKind;
  /** Path of the linking field, such as `panel` or `switchPorts`. */
  readonly fromPath: string;
  /** For a switch port or a port's Network, the ID of the port row that holds the link. */
  readonly fromRowId?: string;
  readonly toRecordId: string;
  /** For a switch port, the ID of the linked port on the other record. */
  readonly toPortId?: string;
}

/**
 * Every link a record of class `definition` holding `values` makes, without repeats. Fields that
 * do not apply to the record make none; malformed values are skipped (validation reports them).
 * User attributes are never linkable, so only the class's own fields are read.
 */
export function recordLinks(
  definition: ClassDefinition,
  values: Readonly<Record<string, unknown>>,
): RecordLink[] {
  const links = new Map<string, RecordLink>();
  const add = (link: RecordLink) => links.set(linkKey(link), link);
  walkFields(applicableFields(definition.fields, values), (path, field) => {
    const value = valueAtPath(values, path);
    if (!Array.isArray(value)) return;
    const items: unknown[] = value;
    if (field.type === 'reference' || field.type === 'children') {
      for (const id of items) {
        if (typeof id === 'string') add({ kind: field.type, fromPath: path, toRecordId: id });
      }
    } else if (field.type === 'ports') {
      for (const row of items) {
        if (!isObject(row) || typeof row['id'] !== 'string') continue;
        const { id, networkId } = row;
        if (typeof networkId !== 'string' || networkId === '') continue;
        add({ kind: 'portNetwork', fromPath: path, fromRowId: id, toRecordId: networkId });
      }
    } else if (field.type === 'switchPorts') {
      for (const row of items) {
        const link = portLinkOf(row);
        if (link === undefined) continue;
        add({
          kind: 'switchPort',
          fromPath: path,
          fromRowId: link.rowId,
          toRecordId: link.recordId,
          toPortId: link.portId,
        });
      }
    }
  });
  return [...links.values()];
}

/**
 * A key naming `link` from its record: `fromPath|fromRowId|toRecordId|toPortId`, empty parts
 * left blank. Prefixed with the linking record's ID, it identifies a stored link.
 */
export function linkKey(link: RecordLink): string {
  return [link.fromPath, link.fromRowId ?? '', link.toRecordId, link.toPortId ?? ''].join('|');
}

/**
 * The new value of the field that makes `link`, in a record holding `values`, with the link moved
 * to record `to`, or cleared when `to` is `undefined`. A reference or children field swaps or
 * drops the ID, without repeats; a port row's Network becomes `to` or unassigned (empty); a
 * switch port is unlinked, since its port belongs to the old record. Used to reassign or clear
 * what blocks a delete, and to take a deleted child out of its parent's list.
 */
export function rewriteLink(
  values: Readonly<Record<string, unknown>>,
  link: RecordLink,
  to: string | undefined,
): unknown[] {
  const current = valueAtPath(values, link.fromPath);
  const items: unknown[] = Array.isArray(current) ? current : [];
  switch (link.kind) {
    case 'reference':
    case 'children': {
      const ids = items.flatMap((id) => (id === link.toRecordId ? (to ?? []) : [id]));
      return [...new Set(ids)];
    }
    case 'portNetwork':
      return items.map((row) =>
        isLinkRow(row, link) && row['networkId'] === link.toRecordId
          ? { ...row, networkId: to ?? '' }
          : row,
      );
    case 'switchPort':
      return items.map((row) => {
        if (!isLinkRow(row, link)) return row;
        const portLink = portLinkOf(row);
        if (portLink?.recordId !== link.toRecordId || portLink.portId !== link.toPortId) {
          return row;
        }
        return Object.fromEntries(Object.entries(row).filter(([key]) => key !== 'link'));
      });
  }
}

/** Whether `row` is the port row that holds `link`. */
function isLinkRow(row: unknown, link: RecordLink): row is Readonly<Record<string, unknown>> {
  return isObject(row) && row['id'] === link.fromRowId;
}

/** The row ID and link of a switch port row, when it links somewhere. */
function portLinkOf(row: unknown): (PortLink & { readonly rowId: string }) | undefined {
  if (!isObject(row) || typeof row['id'] !== 'string' || !isObject(row['link'])) return undefined;
  const { recordId, portId } = row['link'];
  if (typeof recordId !== 'string' || typeof portId !== 'string') return undefined;
  return { rowId: row['id'], recordId, portId };
}

function isObject(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
