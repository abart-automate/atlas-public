/**
 * The in-app camera (`getUserMedia`) behind Rapid capture (DECISIONS › Capture) and the camera
 * spikes. It opens the rear camera at the largest size it reports, shows it in a preview element
 * and takes shots in one of two ways:
 *
 * - **frame**: the preview's current frame, drawn to a canvas and saved as JPEG. Fast (about
 *   0.2 s a shot on an iPhone 14) and about the size of the camera's own photo.
 * - **photo**: `ImageCapture.takePhoto()`, the browser's still-photo path. On the iPhone 14 it was
 *   0.5–1.4 s and 7–10 MB a shot for the same 12.2 MP (spike C1).
 *
 * {@link chooseShotMethod} picks a frame when the video stream already delivers the full photo
 * size, and a photo only when the stream is smaller (risk R-01 in ANDROID_PENDING).
 *
 * @packageDocumentation
 */

import { CameraControls } from './camera-controls.ts';

// ANDROID-RISK: R-01 (the video stream may be smaller than the sensor on Android, so shots go
// through takePhoto), R-02 (`facingMode: environment` may pick an ultra-wide back camera).

/** The parts of `ImageCapture` used here; it is not in TypeScript's DOM types. */
export interface ImageCaptureApi {
  getPhotoCapabilities(): Promise<{ imageWidth?: { max: number }; imageHeight?: { max: number } }>;
  takePhoto(settings?: { imageWidth?: number; imageHeight?: number }): Promise<Blob>;
}
type ImageCaptureConstructor = new (track: MediaStreamTrack) => ImageCaptureApi;

/** `ImageCapture`, where the browser has it (Chromium; Safari from version 27 on the iPhone 14). */
export const ImageCaptureClass = (globalThis as { ImageCapture?: ImageCaptureConstructor })
  .ImageCapture;

/** JPEG quality for frames grabbed from the video stream. */
export const FRAME_JPEG_QUALITY = 0.92;

/** Asks for far more than any phone camera offers, so the browser picks its highest mode. */
const MAX_VIDEO_CONSTRAINTS: MediaTrackConstraints = {
  facingMode: { ideal: 'environment' },
  width: { ideal: 8192 },
  height: { ideal: 8192 },
};

/** A pixel size; either side may be unknown. */
export interface PixelSize {
  readonly width?: number;
  readonly height?: number;
}

/** How a shot is taken: a frame of the preview, or `ImageCapture.takePhoto()`. */
export type ShotMethod = 'frame' | 'photo';

/**
 * Picks how to take shots. Without a still-photo size (no `ImageCapture`, or it reported none) a
 * frame is the only way. With one, a frame is used when the stream has at least as many pixels as
 * the photo (sides compared as a count, since one may be portrait and the other landscape), and a
 * photo when the stream is smaller or its size is unknown.
 */
export function chooseShotMethod(stream: PixelSize, photo: PixelSize | undefined): ShotMethod {
  const pixels = (size: PixelSize | undefined) =>
    size?.width === undefined || size.height === undefined ? undefined : size.width * size.height;
  const photoPixels = pixels(photo);
  if (photoPixels === undefined) return 'frame';
  const streamPixels = pixels(stream);
  return streamPixels !== undefined && streamPixels >= photoPixels ? 'frame' : 'photo';
}

/** A running camera and what it reported about itself. */
export interface OpenCamera {
  readonly stream: MediaStream;
  readonly track: MediaStreamTrack;
  /** The largest still-photo size `ImageCapture` offers, when it offers one. */
  readonly photoSize: PixelSize | undefined;
  /** Label, settings and capabilities, for spike and device-check results. */
  readonly details: Record<string, unknown>;
}

/** The largest still-photo size `ImageCapture` reports for `track`, if any. */
async function photoSizeOf(track: MediaStreamTrack): Promise<PixelSize | undefined> {
  if (ImageCaptureClass === undefined) return undefined;
  try {
    const { imageWidth, imageHeight } = await new ImageCaptureClass(track).getPhotoCapabilities();
    if (imageWidth === undefined || imageHeight === undefined) return undefined;
    return { width: imageWidth.max, height: imageHeight.max };
  } catch {
    return undefined;
  }
}

/** Starts the rear camera at the highest resolution it reports. */
export async function openCamera(): Promise<OpenCamera> {
  const stream = await navigator.mediaDevices.getUserMedia({
    video: MAX_VIDEO_CONSTRAINTS,
    audio: false,
  });
  const [track] = stream.getVideoTracks();
  if (track === undefined) throw new Error('No video track');
  // Typed as always present, but missing in older Firefox.
  const capabilities: MediaTrackCapabilities =
    'getCapabilities' in track ? track.getCapabilities() : {};
  // Ask again for the exact maximum the camera reports, where it reports one.
  if (capabilities.width?.max !== undefined && capabilities.height?.max !== undefined) {
    await track
      .applyConstraints({
        width: { ideal: capabilities.width.max },
        height: { ideal: capabilities.height.max },
      })
      .catch(() => undefined);
  }
  const photoSize = await photoSizeOf(track);
  // Device and group IDs identify the camera to this site; results do not need them.
  const settings: Partial<MediaTrackSettings> = { ...track.getSettings() };
  delete settings.deviceId;
  delete settings.groupId;
  return {
    stream,
    track,
    photoSize,
    details: {
      cameraLabel: track.label,
      trackSettings: settings,
      trackCapabilities: capabilities,
      photoCapabilities: photoSize ?? 'ImageCapture unsupported or no photo size',
    },
  };
}

/** How long a capture waits for a camera that has just started. */
const FIRST_FRAME_TIMEOUT_MS = 3000;

/** Resolves when the preview shows its first frame; fails if the camera never starts. */
function firstFrame(video: HTMLVideoElement): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error('The camera has not started yet'));
    }, FIRST_FRAME_TIMEOUT_MS);
    video.addEventListener(
      'loadeddata',
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });
}

/** Grabs the preview's current frame as a JPEG at the stream's full resolution. */
export async function grabFrame(video: HTMLVideoElement): Promise<Blob> {
  if (video.videoWidth === 0) await firstFrame(video);
  const canvas = document.createElement('canvas');
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  canvas.getContext('2d')?.drawImage(video, 0, 0);
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (result) => {
        if (result === null) reject(new Error('toBlob returned null'));
        else resolve(result);
      },
      'image/jpeg',
      FRAME_JPEG_QUALITY,
    );
  });
}

/** Takes a still photo at the largest size `ImageCapture` offers. */
export async function takePhoto(track: MediaStreamTrack): Promise<Blob> {
  if (ImageCaptureClass === undefined) throw new Error('ImageCapture unsupported');
  const capture = new ImageCaptureClass(track);
  const { imageWidth, imageHeight } = await capture.getPhotoCapabilities();
  return capture.takePhoto({
    ...(imageWidth && { imageWidth: imageWidth.max }),
    ...(imageHeight && { imageHeight: imageHeight.max }),
  });
}

/** A started in-app camera showing in a preview, ready to shoot. */
export interface CameraShooter {
  /** How shots are taken, from {@link chooseShotMethod}. */
  readonly method: ShotMethod;
  /** Zoom and torch, where the camera offers them. */
  readonly controls: CameraControls;
  /** Camera label, settings and capabilities, for results. */
  readonly details: Record<string, unknown>;
  /** Takes one shot. */
  shoot(): Promise<Blob>;
  /** Releases the camera and clears the preview. */
  stop(): void;
}

/**
 * Starts the rear camera and shows it in `preview` (which should be `playsInline` and `muted`, as
 * iOS requires for an inline preview).
 */
export async function startCamera(preview: HTMLVideoElement): Promise<CameraShooter> {
  const camera = await openCamera();
  preview.srcObject = camera.stream;
  await preview.play().catch(() => undefined);
  const settings = camera.track.getSettings();
  const method = chooseShotMethod(settings, camera.photoSize);
  return {
    method,
    controls: new CameraControls(camera.track),
    details: { ...camera.details, shotMethod: method },
    shoot: () => (method === 'photo' ? takePhoto(camera.track) : grabFrame(preview)),
    stop: () => {
      camera.stream.getTracks().forEach((track) => {
        track.stop();
      });
      preview.srcObject = null;
    },
  };
}
