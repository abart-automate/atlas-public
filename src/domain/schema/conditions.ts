/**
 * Conditional fields: a field or group that applies only while another field of the record holds
 * given values, such as Card `ports` only for controller and network cards. Fields that do not
 * apply are neither validated nor counted.
 *
 * @packageDocumentation
 */
import type { FieldCondition, FieldDefinition } from '../fields/field-definition.ts';
import { findField, walkFields } from './field-tree.ts';

/** The value at a field path such as `input.voltage` in a record's data, or `undefined`. */
export function valueAtPath(data: Readonly<Record<string, unknown>>, path: string): unknown {
  let current: unknown = data;
  for (const key of path.split('.')) {
    if (typeof current !== 'object' || current === null || Array.isArray(current)) return undefined;
    current = (current as Readonly<Record<string, unknown>>)[key];
  }
  return current;
}

/** Whether `condition` is met by a record's data. */
export function conditionMet(
  condition: FieldCondition,
  data: Readonly<Record<string, unknown>>,
): boolean {
  const value = valueAtPath(data, condition.path);
  return (
    (typeof value === 'string' || typeof value === 'boolean') && condition.values.includes(value)
  );
}

/**
 * The fields that apply to a record with `data`: conditional fields and groups whose condition is
 * not met are left out, at every level.
 */
export function applicableFields(
  fields: readonly FieldDefinition[],
  data: Readonly<Record<string, unknown>>,
): FieldDefinition[] {
  return fields
    .filter((field) => field.when === undefined || conditionMet(field.when, data))
    .map((field) =>
      field.type === 'group' ? { ...field, fields: applicableFields(field.fields, data) } : field,
    );
}

/**
 * Definition-time checks of every condition in a class's fields. A condition must name an
 * unconditional enum or boolean field outside itself, with values that field can hold. Keeping
 * condition fields unconditional means a stale value can never switch a field on.
 */
export function conditionProblems(fields: readonly FieldDefinition[]): string[] {
  const problems: string[] = [];
  walkFields(fields, (path, field) => {
    const condition = field.when;
    if (condition === undefined) return;
    const report = (message: string) => problems.push(`${path}: ${message}`);
    const target = findField(fields, condition.path);
    if (target === undefined) {
      report(`condition field "${condition.path}" not found`);
      return;
    }
    if (condition.path === path || condition.path.startsWith(`${path}.`)) {
      report('a field cannot depend on itself');
      return;
    }
    const prefixes = condition.path.split('.').map((_, i, keys) => keys.slice(0, i + 1).join('.'));
    if (prefixes.some((prefix) => findField(fields, prefix)?.when !== undefined)) {
      report(`condition field "${condition.path}" must not be conditional itself`);
    }
    if (condition.values.length === 0) report('a condition needs at least one value');
    if (target.type === 'enum') {
      for (const value of condition.values) {
        if (!target.options.some((option) => option.value === value)) {
          report(`"${String(value)}" is not an option of "${condition.path}"`);
        }
      }
    } else if (target.type === 'boolean') {
      if (condition.values.some((value) => typeof value !== 'boolean')) {
        report(`"${condition.path}" is yes/no, so its values must be true or false`);
      }
    } else {
      report(`condition field "${condition.path}" must be an enum or yes/no field`);
    }
  });
  return problems;
}
