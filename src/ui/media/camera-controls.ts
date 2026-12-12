/**
 * Zoom and torch on the in-app camera (DECISIONS › Camera controls), for Rapid photos and in-app
 * video. A control exists only when the camera's track reports it (iPhone 14 in Safari: zoom 0.5×
 * to 10×, torch); a phone that reports neither shows no controls. Autofocus stays automatic.
 *
 * @packageDocumentation
 */

// ANDROID-RISK: R-14 (zoom and torch vary by phone and lens; some report none).

/** A zoom range the camera reports. */
export interface ZoomRange {
  readonly min: number;
  readonly max: number;
}

/** What the camera offers. */
export interface CameraOffers {
  readonly zoom: ZoomRange | undefined;
  readonly torch: boolean;
}

/** The zoom steps offered as buttons, where the range allows: ultra-wide, normal, then closer. */
const ZOOM_STEPS = [0.5, 1, 2, 3, 5, 10] as const;

/** A number in `value`, if it is one. */
function numberIn(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/**
 * What a track's capabilities (`MediaStreamTrack.getCapabilities()`) offer. `zoom` and `torch`
 * are not in TypeScript's DOM types, so the value is read without trusting its shape.
 */
export function cameraOffers(capabilities: unknown): CameraOffers {
  if (typeof capabilities !== 'object' || capabilities === null) {
    return { zoom: undefined, torch: false };
  }
  const { zoom, torch } = capabilities as { zoom?: unknown; torch?: unknown };
  let range: ZoomRange | undefined;
  if (typeof zoom === 'object' && zoom !== null) {
    const min = numberIn((zoom as { min?: unknown }).min);
    const max = numberIn((zoom as { max?: unknown }).max);
    if (min !== undefined && max !== undefined && max > min) range = { min, max };
  }
  // Safari reports `torch: true`; Chromium reports `torch: [false, true]` style lists.
  const hasTorch = torch === true || (Array.isArray(torch) && torch.includes(true));
  return { zoom: range, torch: hasTorch };
}

/** The zoom buttons for `range`: the standard steps inside it. */
export function zoomSteps(range: ZoomRange | undefined): number[] {
  if (range === undefined) return [];
  return ZOOM_STEPS.filter((step) => step >= range.min && step <= range.max);
}

/** The parts of a camera track the controls use. */
export interface ControllableTrack {
  getCapabilities(): unknown;
  getSettings(): unknown;
  applyConstraints(constraints: { advanced: Record<string, unknown>[] }): Promise<void>;
}

/** The zoom and torch of one running camera. */
export class CameraControls {
  /** What this camera offers. */
  readonly offers: CameraOffers;
  /** The zoom buttons to show; empty without zoom. */
  readonly steps: readonly number[];
  readonly #track: ControllableTrack;

  constructor(track: ControllableTrack) {
    this.#track = track;
    this.offers = cameraOffers(track.getCapabilities());
    this.steps = zoomSteps(this.offers.zoom);
  }

  /** The current zoom, as the track reports it (1 when it reports none). */
  get zoom(): number {
    const settings = this.#track.getSettings();
    const zoom =
      typeof settings === 'object' && settings !== null
        ? numberIn((settings as { zoom?: unknown }).zoom)
        : undefined;
    return zoom ?? 1;
  }

  /**
   * Zooms to `level`, kept inside the camera's range; returns the level asked of the camera.
   * Throws when the camera has no zoom or refuses it.
   */
  async setZoom(level: number): Promise<number> {
    const range = this.offers.zoom;
    if (range === undefined) throw new Error('This camera has no zoom');
    const zoom = Math.min(range.max, Math.max(range.min, level));
    await this.#track.applyConstraints({ advanced: [{ zoom }] });
    return zoom;
  }

  /** Turns the torch on or off. Throws when the camera has none or refuses it. */
  async setTorch(on: boolean): Promise<void> {
    if (!this.offers.torch) throw new Error('This camera has no torch');
    await this.#track.applyConstraints({ advanced: [{ torch: on }] });
  }
}
