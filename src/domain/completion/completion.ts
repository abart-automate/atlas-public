/**
 * Completion: required items complete ÷ required items total, per form section and per record.
 * Pass the effective definition (with the user's required overrides) so the count matches what
 * the user chose.
 *
 * @packageDocumentation
 */
import type { FieldDefinition } from '../fields/field-definition.ts';
import {
  handlerOf,
  isFieldComplete,
  type ValidationContext,
} from '../fields/field-type-registry.ts';
import { applicableFields } from '../schema/conditions.ts';
import type { ClassDefinition } from '../schema/define-class.ts';

/** Required items complete, out of required items in total. */
export interface Completion {
  readonly done: number;
  readonly total: number;
}

/** One form section's completion. */
export interface SectionCompletion extends Completion {
  readonly id: string;
  readonly label: string;
}

/** A record's completion, and each of its sections'. */
export interface RecordCompletion extends Completion {
  readonly sections: readonly SectionCompletion[];
}

/** No required items. */
export const NOTHING_REQUIRED: Completion = { done: 0, total: 0 };

/** The sum of completions, such as a record's sections or a Controller and its Cards. */
export function sumCompletion(parts: readonly Completion[]): Completion {
  return parts.reduce(
    (sum, part) => ({ done: sum.done + part.done, total: sum.total + part.total }),
    NOTHING_REQUIRED,
  );
}

/**
 * Completion as a whole percentage, rounded down so that 100 means every item is done. Nothing
 * required is 100.
 */
export function completionPercent({ done, total }: Completion): number {
  return total === 0 ? 100 : Math.floor((done / total) * 100);
}

/**
 * The required items of `field` holding `value`. A required field is one item, whatever its type:
 * a list counts once, complete at its `minCount` (so media minimums are one item per slot), and a
 * required group is complete when its own required fields are. An optional group adds up the
 * required fields inside it. Hidden fields and fields that never count (`derived`) add nothing.
 */
function itemsOf(field: FieldDefinition, value: unknown, context: ValidationContext): Completion {
  if (field.hidden || !handlerOf(field).counted) return NOTHING_REQUIRED;
  if (field.required) return { done: isFieldComplete(field, value, context) ? 1 : 0, total: 1 };
  if (field.type !== 'group') return NOTHING_REQUIRED;
  const values = isObject(value) ? value : {};
  return sumCompletion(field.fields.map((child) => itemsOf(child, values[child.id], context)));
}

function isObject(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * The completion of a record of class `definition` holding `data`. Fields that do not apply to the
 * record (conditional fields whose condition is not met) are not counted.
 */
export function recordCompletion(
  definition: ClassDefinition,
  data: unknown,
  context: ValidationContext = {},
): RecordCompletion {
  const values = isObject(data) ? data : {};
  const applicable = new Map(
    applicableFields(definition.fields, values).map((field) => [field.id, field]),
  );
  const sections = definition.sections.map(({ id, label, fieldIds }) => ({
    id,
    label,
    ...sumCompletion(
      fieldIds.flatMap((fieldId) => {
        const field = applicable.get(fieldId);
        return field === undefined ? [] : [itemsOf(field, values[fieldId], context)];
      }),
    ),
  }));
  return { ...sumCompletion(sections), sections };
}
