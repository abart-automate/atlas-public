/**
 * Walking a tree of field definitions by field path.
 *
 * @packageDocumentation
 */
import type { FieldDefinition } from '../fields/field-definition.ts';
import { fieldPath } from '../fields/field-type-registry.ts';

/**
 * Calls `visit` for every field in `fields` and inside their groups, parents first.
 *
 * @param parent - path of the enclosing group, `''` at the top level
 */
export function walkFields(
  fields: readonly FieldDefinition[],
  visit: (path: string, field: FieldDefinition) => void,
  parent = '',
): void {
  for (const field of fields) {
    const path = fieldPath(parent, field.id);
    visit(path, field);
    if (field.type === 'group') walkFields(field.fields, visit, path);
  }
}

/** The field at `path` (such as `input.voltage`), or `undefined`. */
export function findField(
  fields: readonly FieldDefinition[],
  path: string,
): FieldDefinition | undefined {
  let found: FieldDefinition | undefined;
  walkFields(fields, (p, field) => {
    if (p === path) found = field;
  });
  return found;
}
