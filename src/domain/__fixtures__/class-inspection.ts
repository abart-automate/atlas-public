/**
 * Test helpers that read a class definition: which paths are required, and media minimums.
 *
 * @packageDocumentation
 */
import type { FieldDefinition } from '../fields/field-definition.ts';
import type { ClassDefinition } from '../schema/define-class.ts';
import { walkFields } from '../schema/field-tree.ts';

/** Paths of the fields in `definition` that match `test`, parents first. */
export function pathsWhere(
  definition: Pick<ClassDefinition, 'fields'>,
  test: (field: FieldDefinition) => boolean,
): string[] {
  const paths: string[] = [];
  walkFields(definition.fields, (path, field) => {
    if (test(field)) paths.push(path);
  });
  return paths;
}

/** Paths of the required fields, media slots aside. */
export function requiredPaths(definition: Pick<ClassDefinition, 'fields'>): string[] {
  return pathsWhere(definition, (field) => field.required && field.type !== 'mediaSlot');
}

/** Required media slot path → its minimum count. */
export function mediaMinimums(
  definition: Pick<ClassDefinition, 'fields'>,
): Record<string, number | undefined> {
  const minimums: Record<string, number | undefined> = {};
  walkFields(definition.fields, (path, field) => {
    if (field.type === 'mediaSlot' && field.required) minimums[path] = field.minCount;
  });
  return minimums;
}
