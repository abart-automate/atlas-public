/**
 * Definition-time checks for a field definition, run when a class is built rather than when data
 * is entered, so a malformed definition never ships.
 *
 * @packageDocumentation
 */
import type { FieldDefinition } from './field-definition.ts';
import { fieldPath } from './field-type-registry.ts';

/** How deep groups may nest: a group may hold a group, which may not hold another. */
export const MAX_GROUP_DEPTH = 2;

/** Field IDs are camelCase: a lower-case letter, then letters and digits. */
const FIELD_ID = /^[a-z][A-Za-z0-9]*$/;

/** The values in `values` that occur more than once. */
function duplicates(values: readonly string[]): string[] {
  return [...new Set(values.filter((value, index) => values.indexOf(value) !== index))];
}

/**
 * Every problem with `field` and the fields inside it, each prefixed with its field path.
 * An empty list means the definition is sound.
 *
 * @param parent - path of the enclosing group, `''` at the top level
 * @param depth - how many groups enclose the field
 */
export function definitionProblems(field: FieldDefinition, parent = '', depth = 0): string[] {
  const path = fieldPath(parent, field.id);
  const problems: string[] = [];
  const report = (message: string) => problems.push(`${path}: ${message}`);
  const noDuplicates = (what: string, values: readonly string[]) => {
    for (const value of duplicates(values)) report(`duplicate ${what} "${value}"`);
  };

  if (!FIELD_ID.test(field.id)) report('field ID must be camelCase');
  if (field.minCount !== undefined && !(Number.isInteger(field.minCount) && field.minCount >= 0)) {
    report('minCount must be a whole number, 0 or more');
  }

  if (
    field.type === 'ports' &&
    field.maxCount !== undefined &&
    !(Number.isInteger(field.maxCount) && field.maxCount >= Math.max(1, field.minCount ?? 1))
  ) {
    report('maxCount must be a whole number, at least minCount and 1');
  }

  switch (field.type) {
    case 'number': {
      const { min, max, integer } = field;
      if (min !== undefined && max !== undefined && min > max) report('min is above max');
      if (field.default !== undefined) {
        const value = field.default;
        if (
          !Number.isFinite(value) ||
          (integer === true && !Number.isInteger(value)) ||
          (min !== undefined && value < min) ||
          (max !== undefined && value > max)
        ) {
          report("the number default is outside the field's limits");
        }
      }
      break;
    }
    case 'enum':
      if (field.options.length === 0) report('an enum needs at least one option');
      if (field.default !== undefined && !field.options.some((o) => o.value === field.default)) {
        report(`default "${field.default}" is not an option`);
      }
      noDuplicates(
        'option',
        field.options.map((option) => option.value),
      );
      break;
    case 'reference':
      if (field.target === '') report('a reference needs a target class');
      break;
    case 'children':
      if (field.childClass === '') report('children need a child class');
      break;
    case 'mediaSlot':
      if (field.accepts.length === 0) report('a media slot must accept at least one kind');
      noDuplicates('media kind', field.accepts);
      break;
    case 'table':
      if (field.columns.length === 0) report('a table needs at least one column');
      noDuplicates(
        'column',
        field.columns.map((column) => column.id),
      );
      if (field.columns.some((column) => column.id === 'id'))
        report('"id" is reserved for the row ID');
      problems.push(...field.columns.flatMap((column) => definitionProblems(column, path, depth)));
      break;
    case 'group':
      if (depth + 1 > MAX_GROUP_DEPTH)
        report(`groups nest at most ${String(MAX_GROUP_DEPTH)} levels`);
      if (field.fields.length === 0) report('a group needs at least one field');
      noDuplicates(
        'field',
        field.fields.map((child) => child.id),
      );
      problems.push(...field.fields.flatMap((child) => definitionProblems(child, path, depth + 1)));
      break;
    default:
      break;
  }
  return problems;
}
