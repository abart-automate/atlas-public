/**
 * The port rows a record holds: every well-formed row of every `ports` field that applies to it.
 * Used to check addresses per Network and to list the ports on a Network.
 *
 * @packageDocumentation
 */
import { applicableFields, valueAtPath } from '../schema/conditions.ts';
import type { ClassDefinition } from '../schema/define-class.ts';
import { walkFields } from '../schema/field-tree.ts';

/** One port row of a record, and where it sits. */
export interface RecordPort {
  /** Path of the ports field, such as `ports` or `managementPort`. */
  readonly fieldPath: string;
  /** Position of the row in the field's list. */
  readonly index: number;
  readonly id: string;
  /** The Network the port is on; empty when none is chosen. */
  readonly networkId: string;
  readonly params: Readonly<Record<string, unknown>>;
}

/** Every port row of a record of `definition` holding `values`. Malformed rows are skipped. */
export function recordPorts(
  definition: ClassDefinition,
  values: Readonly<Record<string, unknown>>,
): RecordPort[] {
  const ports: RecordPort[] = [];
  walkFields(applicableFields(definition.fields, values), (fieldPath, field) => {
    if (field.type !== 'ports') return;
    const rows = valueAtPath(values, fieldPath);
    if (!Array.isArray(rows)) return;
    const items: unknown[] = rows;
    items.forEach((row, index) => {
      if (!isObject(row) || typeof row['id'] !== 'string') return;
      const { id, networkId, params } = row;
      ports.push({
        fieldPath,
        index,
        id,
        networkId: typeof networkId === 'string' ? networkId : '',
        params: isObject(params) ? params : {},
      });
    });
  });
  return ports;
}

function isObject(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
