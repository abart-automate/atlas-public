/**
 * Override helpers shared by the class definitions.
 *
 * @packageDocumentation
 */
import type { FieldOverride } from '../schema/define-class.ts';

/** Overrides that make each path required. */
export function required(...paths: readonly string[]): Record<string, FieldOverride> {
  return Object.fromEntries(paths.map((path) => [path, { required: true }]));
}

/** Overrides that hide each path. */
export function hidden(...paths: readonly string[]): Record<string, FieldOverride> {
  return Object.fromEntries(paths.map((path) => [path, { hidden: true }]));
}

/** Overrides that require at least one item in each media slot. */
export function mediaMinimums(...slots: readonly string[]): Record<string, FieldOverride> {
  return Object.fromEntries(slots.map((slot) => [slot, { required: true, minCount: 1 }]));
}

/**
 * The photo of a part number label. Its ID is not `partNumber`, which the data model also gives
 * the part number field of `productIdentity`.
 */
export const PART_NUMBER_PHOTO = 'partNumberPhoto';

/** Marks the part number photo slot's ID as proposed, and requires one photo. */
export const partNumberPhotoOverride: Record<string, FieldOverride> = {
  [PART_NUMBER_PHOTO]: {
    required: true,
    minCount: 1,
    proposed:
      'ID partNumberPhoto, as the data model gives the slot and the part number field one ID',
  },
};
