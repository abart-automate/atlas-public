/**
 * Required overrides: the user's changes to which fields count toward completion, kept in Settings
 * keyed `classId.fieldPath` (such as `panel.nameplate.voltage`). The class definition holds the
 * defaults; "Reset to default" deletes the key.
 *
 * @packageDocumentation
 */
import { z } from 'zod';
import { definitionProblems } from '../fields/check-definition.ts';
import type { FieldDefinition } from '../fields/field-definition.ts';
import { fieldPath } from '../fields/field-type-registry.ts';
import type { ClassDefinition } from './define-class.ts';
import { findField } from './field-tree.ts';

/** Checks one stored override: whether the field is required, and for lists how many items. */
export const requirementOverrideSchema = z.strictObject({
  required: z.boolean().exactOptional(),
  minCount: z.int().min(0).exactOptional(),
});

/** One field's override. A key left out keeps the class default. */
export type RequirementOverride = z.infer<typeof requirementOverrideSchema>;

/**
 * Every override as stored, keyed `classId.fieldPath`. Values are `unknown` because they come from
 * storage and are checked when applied.
 */
export type RequirementOverrides = Readonly<Record<string, unknown>>;

/** A class definition with the user's overrides applied, and the overrides that could not be. */
export interface EffectiveDefinition {
  readonly definition: ClassDefinition;
  /** Each override not applied and why, prefixed with its key. */
  readonly problems: readonly string[];
}

/** The Settings key of the override for the field at `path` in class `classId`. */
export function overrideKey(classId: string, path: string): string {
  return `${classId}.${path}`;
}

/** `overrides` with the override for `classId` and `path` set to `override`. */
export function withOverride(
  overrides: RequirementOverrides,
  classId: string,
  path: string,
  override: RequirementOverride,
): RequirementOverrides {
  return { ...overrides, [overrideKey(classId, path)]: override };
}

/** `overrides` without the override for `classId` and `path`: "Reset to default". */
export function withoutOverride(
  overrides: RequirementOverrides,
  classId: string,
  path: string,
): RequirementOverrides {
  const key = overrideKey(classId, path);
  return Object.fromEntries(Object.entries(overrides).filter(([other]) => other !== key));
}

/**
 * `definition` with the user's overrides applied. Overrides for other classes are ignored. One
 * that names no field, is malformed or would make the field unsound (a `minCount` above a port
 * list's `maxCount`) is reported and not applied, so a stale setting never breaks a class.
 */
export function effectiveDefinition(
  definition: ClassDefinition,
  overrides: RequirementOverrides,
): EffectiveDefinition {
  const problems: string[] = [];
  const byPath = new Map<string, RequirementOverride>();
  const prefix = overrideKey(definition.id, '');
  for (const [key, raw] of Object.entries(overrides)) {
    if (!key.startsWith(prefix)) continue;
    const path = key.slice(prefix.length);
    const parsed = requirementOverrideSchema.safeParse(raw);
    if (findField(definition.fields, path) === undefined) problems.push(`${key}: no such field`);
    else if (!parsed.success) problems.push(`${key}: not a valid override`);
    else byPath.set(path, parsed.data);
  }

  const apply = (fields: readonly FieldDefinition[], parent: string): FieldDefinition[] =>
    fields.map((field) => {
      const path = fieldPath(parent, field.id);
      const override = byPath.get(path);
      let changed = field;
      if (override !== undefined) {
        const candidate: FieldDefinition = { ...field, ...override };
        const unsound = definitionProblems(candidate, parent);
        if (unsound.length === 0) changed = candidate;
        else problems.push(...unsound.map((problem) => `${prefix}${problem}`));
      }
      return changed.type === 'group'
        ? { ...changed, fields: apply(changed.fields, path) }
        : changed;
    });

  return { definition: { ...definition, fields: apply(definition.fields, '') }, problems };
}
