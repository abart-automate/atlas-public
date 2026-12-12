/**
 * Photo size at export (DECISIONS › Reduced size, Resolution cap): originals are never changed on
 * the phone; an export may re-encode photos to a longest edge, from the "Reduced size" option and
 * the project's resolution cap, whichever is smaller.
 *
 * @packageDocumentation
 */

/** Longest edge of a "Reduced size" photo, in pixels. */
export const REDUCED_EDGE = 2048;

/** JPEG quality of a re-encoded photo, 0–1. */
export const REDUCED_QUALITY = 0.85;

/** The project field holding the resolution cap (a number in px; Project class). */
export const RESOLUTION_CAP_FIELD = 'resolutionCap';

/** The project's resolution cap from its values, when one is set (a whole number of px ≥ 1). */
export function resolutionCap(
  projectValues: Readonly<Record<string, unknown>>,
): number | undefined {
  const field: unknown = projectValues[RESOLUTION_CAP_FIELD];
  if (typeof field !== 'object' || field === null || !('value' in field)) return undefined;
  const { value } = field;
  return typeof value === 'number' && Number.isFinite(value) && value >= 1
    ? Math.floor(value)
    : undefined;
}

/**
 * The longest edge photos are exported at, or `undefined` to export originals: the smaller of
 * {@link REDUCED_EDGE} (when `reduced`) and the project's cap.
 */
export function exportEdge(reduced: boolean, cap: number | undefined): number | undefined {
  const edges = [...(reduced ? [REDUCED_EDGE] : []), ...(cap === undefined ? [] : [cap])];
  return edges.length === 0 ? undefined : Math.min(...edges);
}

/**
 * Whether a photo of this size may need re-encoding for `edge`: when its longest side is larger,
 * or its size is not known (the encoder then decides).
 */
export function mayExceedEdge(
  size: { readonly width?: number; readonly height?: number },
  edge: number,
): boolean {
  if (size.width === undefined || size.height === undefined) return true;
  return Math.max(size.width, size.height) > edge;
}
