/**
 * The port rows a record holds: every well-formed row of every `ports` and `switchPorts` field
 * that applies to it. Used to check addresses per Network, to list the ports on a Network, and to
 * offer ports to the switch port picker.
 *
 * @packageDocumentation
 */
import { applicableFields, valueAtPath } from '../schema/conditions.ts';
import type { ClassDefinition } from '../schema/define-class.ts';
import { walkFields } from '../schema/field-tree.ts';

/** One port row of a record, and where it sits. */
export interface RecordPort {
  /** The type of the field holding it. */
  readonly fieldType: 'ports' | 'switchPorts';
  /** Path of the field, such as `ports`, `managementPort` or `switchPorts`. */
  readonly fieldPath: string;
  /** Position of the row in the field's list. */
  readonly index: number;
  readonly id: string;
  /** Port number as printed on the equipment; empty when not text. */
  readonly number: string;
  /** The Network a `ports` row is on; empty when none is chosen, and for a switch port. */
  readonly networkId: string;
  /** A `ports` row's parameters; empty for a switch port. */
  readonly params: Readonly<Record<string, unknown>>;
  /** The whole stored row, for what only one field type has (a switch port's VLAN and link). */
  readonly row: Readonly<Record<string, unknown>>;
}

/**
 * Every port row of a record of `definition` holding `values`, in field order. Malformed rows
 * (not an object, or no string ID) are skipped.
 */
export function recordPorts(
  definition: ClassDefinition,
  values: Readonly<Record<string, unknown>>,
): RecordPort[] {
  const ports: RecordPort[] = [];
  walkFields(applicableFields(definition.fields, values), (fieldPath, field) => {
    const fieldType = field.type;
    if (fieldType !== 'ports' && fieldType !== 'switchPorts') return;
    const rows = valueAtPath(values, fieldPath);
    if (!Array.isArray(rows)) return;
    const items: unknown[] = rows;
    items.forEach((row, index) => {
      if (!isObject(row) || typeof row['id'] !== 'string') return;
      const { id, number, networkId, params } = row;
      const own = fieldType === 'ports';
      ports.push({
        fieldType,
        fieldPath,
        index,
        id,
        number: typeof number === 'string' ? number : '',
        networkId: own && typeof networkId === 'string' ? networkId : '',
        params: own && isObject(params) ? params : {},
        row,
      });
    });
  });
  return ports;
}

function isObject(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
