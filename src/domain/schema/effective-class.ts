/**
 * The class definition a record is checked and counted against: the shipped definition with the
 * user's attributes added, then the user's required overrides applied (so overrides can make an
 * attribute required, keyed `classId.userData.<id>`).
 *
 * @packageDocumentation
 */
import type { ClassDefinition } from './define-class.ts';
import {
  effectiveDefinition,
  type EffectiveDefinition,
  type RequirementOverrides,
} from './requirement-overrides.ts';
import { withUserAttributes, type UserAttributes } from './user-attributes.ts';

/**
 * `definition` with `attributes` added and `overrides` applied. Problems from both steps are
 * reported, and what caused them is left out, so stale settings never break a class.
 */
export function effectiveClass(
  definition: ClassDefinition,
  attributes: UserAttributes,
  overrides: RequirementOverrides,
): EffectiveDefinition {
  const withAttributes = withUserAttributes(definition, attributes);
  const applied = effectiveDefinition(withAttributes.definition, overrides);
  return {
    definition: applied.definition,
    problems: [...withAttributes.problems, ...applied.problems],
  };
}
