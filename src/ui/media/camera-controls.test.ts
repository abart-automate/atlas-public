import { describe, expect, it } from 'vitest';
import {
  CameraControls,
  cameraOffers,
  zoomSteps,
  type ControllableTrack,
} from './camera-controls.ts';

/** A track with the given capabilities that records what it is asked and applies zoom. */
function fakeTrack(capabilities: unknown, refuse = false) {
  const applied: Record<string, unknown>[] = [];
  let zoom: number | undefined;
  const track: ControllableTrack = {
    getCapabilities: () => capabilities,
    getSettings: () => (zoom === undefined ? {} : { zoom }),
    applyConstraints: ({ advanced }) => {
      if (refuse) return Promise.reject(new Error('OverconstrainedError'));
      applied.push(...advanced);
      const asked = advanced[0]?.['zoom'];
      if (typeof asked === 'number') zoom = asked;
      return Promise.resolve();
    },
  };
  return { track, applied };
}

/** What the iPhone 14 reported in Safari (D2 device check). */
const IPHONE_14 = { zoom: { max: 10, min: 0.5 }, torch: true, facingMode: ['environment'] };

describe('cameraOffers', () => {
  it('reads zoom and torch as Safari reports them', () => {
    expect(cameraOffers(IPHONE_14)).toEqual({ zoom: { min: 0.5, max: 10 }, torch: true });
  });

  it('reads a torch reported as a list of allowed values (Chromium)', () => {
    expect(cameraOffers({ torch: [false, true] }).torch).toBe(true);
    expect(cameraOffers({ torch: [false] }).torch).toBe(false);
  });

  it('offers nothing for a camera that reports neither, or nonsense', () => {
    expect(cameraOffers({})).toEqual({ zoom: undefined, torch: false });
    expect(cameraOffers(null)).toEqual({ zoom: undefined, torch: false });
    expect(cameraOffers({ zoom: { min: 1, max: 1 } }).zoom).toBeUndefined();
    expect(cameraOffers({ zoom: { min: 'a', max: 3 } }).zoom).toBeUndefined();
    expect(cameraOffers({ zoom: 2 }).zoom).toBeUndefined();
  });
});

describe('zoomSteps', () => {
  it('offers the standard steps inside the range', () => {
    expect(zoomSteps({ min: 0.5, max: 10 })).toEqual([0.5, 1, 2, 3, 5, 10]);
    expect(zoomSteps({ min: 1, max: 4 })).toEqual([1, 2, 3]);
    expect(zoomSteps(undefined)).toEqual([]);
  });
});

describe('CameraControls', () => {
  it('zooms within the range and turns the torch on and off', async () => {
    const { track, applied } = fakeTrack(IPHONE_14);
    const controls = new CameraControls(track);
    expect(controls.steps).toEqual([0.5, 1, 2, 3, 5, 10]);
    expect(controls.zoom).toBe(1);
    expect(await controls.setZoom(2)).toBe(2);
    expect(controls.zoom).toBe(2);
    expect(await controls.setZoom(25)).toBe(10);
    expect(await controls.setZoom(0.1)).toBe(0.5);
    await controls.setTorch(true);
    await controls.setTorch(false);
    expect(applied).toEqual([
      { zoom: 2 },
      { zoom: 10 },
      { zoom: 0.5 },
      { torch: true },
      { torch: false },
    ]);
  });

  it('refuses controls the camera does not offer', async () => {
    const controls = new CameraControls(fakeTrack({}).track);
    expect(controls.steps).toEqual([]);
    await expect(controls.setZoom(2)).rejects.toThrow('no zoom');
    await expect(controls.setTorch(true)).rejects.toThrow('no torch');
  });

  it('passes on a camera that refuses a setting', async () => {
    const controls = new CameraControls(fakeTrack(IPHONE_14, true).track);
    await expect(controls.setTorch(true)).rejects.toThrow('OverconstrainedError');
  });
});
