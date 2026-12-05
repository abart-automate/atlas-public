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
import { applicableFields, valueAtPath } from '../schema/conditions.ts';
import type { ClassDefinition } from '../schema/define-class.ts';
import { walkFields } from '../schema/field-tree.ts';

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

/**
 * The sum of completions, by items rather than by percentages: a record's sections, a Controller
 * and its Cards, or the records of a Panel, Area or Project.
 */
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
 * The completion of a child record by ID (a Card in a Controller), itself rolled up, or
 * `undefined` when the child is not known.
 */
export type ChildCompletion = (childId: string) => Completion | undefined;

/**
 * The completion of a record of class `definition` holding `data`. Fields that do not apply to the
 * record (conditional fields whose condition is not met) are not counted.
 *
 * With `childCompletion`, the required items of each child record (a Controller's Cards) are added
 * to the section holding the `children` field and to the total. A child that is not known adds
 * nothing.
 */
export function recordCompletion(
  definition: ClassDefinition,
  data: unknown,
  context: ValidationContext = {},
  childCompletion?: ChildCompletion,
): RecordCompletion {
  const values = isObject(data) ? data : {};
  const fields = applicableFields(definition.fields, values);
  const applicable = new Map(fields.map((field) => [field.id, field]));
  const children = childItems(fields, values, childCompletion);
  const sections = definition.sections.map(({ id, label, fieldIds }) => ({
    id,
    label,
    ...sumCompletion(
      fieldIds.flatMap((fieldId) => {
        const field = applicable.get(fieldId);
        if (field === undefined) return [];
        return [itemsOf(field, values[fieldId], context), ...(children.get(fieldId) ?? [])];
      }),
    ),
  }));
  return { ...sumCompletion(sections), sections };
}

/** The completions of the children each top-level field holds (itself or in its groups). */
function childItems(
  fields: readonly FieldDefinition[],
  values: Readonly<Record<string, unknown>>,
  childCompletion: ChildCompletion | undefined,
): Map<string, Completion[]> {
  const items = new Map<string, Completion[]>();
  if (childCompletion === undefined) return items;
  walkFields(fields, (path, field) => {
    if (field.type !== 'children') return;
    const ids = valueAtPath(values, path);
    if (!Array.isArray(ids)) return;
    const topLevel = path.split('.')[0] ?? path;
    for (const id of new Set(ids)) {
      const completion = typeof id === 'string' ? childCompletion(id) : undefined;
      if (completion !== undefined)
        items.set(topLevel, [...(items.get(topLevel) ?? []), completion]);
    }
  });
  return items;
}
