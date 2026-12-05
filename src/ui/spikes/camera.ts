/** The in-app camera (getUserMedia) used by the camera spikes. */
import { useEffect, useRef, useState } from 'react';
import { errorText } from './spike-utils.ts';

/** The parts of Chromium's `ImageCapture` the spikes use; it is not in TypeScript's DOM types. */
export interface ImageCaptureApi {
  getPhotoCapabilities(): Promise<{ imageWidth?: { max: number }; imageHeight?: { max: number } }>;
  takePhoto(settings?: { imageWidth?: number; imageHeight?: number }): Promise<Blob>;
}
type ImageCaptureConstructor = new (track: MediaStreamTrack) => ImageCaptureApi;

/** `ImageCapture`, present in Chromium (e.g. Chrome on Android) and missing in Safari. */
export const ImageCaptureClass = (globalThis as { ImageCapture?: ImageCaptureConstructor })
  .ImageCapture;

/** JPEG quality for frames grabbed from the video stream. */
const FRAME_JPEG_QUALITY = 0.92;

/** Asks for far more than any phone camera offers, so the browser picks its highest mode. */
const MAX_VIDEO_CONSTRAINTS: MediaTrackConstraints = {
  facingMode: { ideal: 'environment' },
  width: { ideal: 8192 },
  height: { ideal: 8192 },
};

/** A running camera and what it reported about itself. */
export interface OpenCamera {
  stream: MediaStream;
  track: MediaStreamTrack;
  /** Label, settings and capabilities, for the results. */
  details: Record<string, unknown>;
}

/** Starts the rear camera at the highest resolution it reports. */
async function openCamera(): Promise<OpenCamera> {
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
  const photoCapabilities = ImageCaptureClass
    ? await new ImageCaptureClass(track).getPhotoCapabilities().catch(errorText)
    : 'ImageCapture unsupported';
  // Device and group IDs identify the camera to this site; the write-up does not need them.
  const settings: Partial<MediaTrackSettings> = { ...track.getSettings() };
  delete settings.deviceId;
  delete settings.groupId;
  return {
    stream,
    track,
    details: {
      cameraLabel: track.label,
      trackSettings: settings,
      trackCapabilities: capabilities,
      photoCapabilities,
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

/** Grabs the current video frame as a JPEG at the stream's full resolution. */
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

/** Takes a photo at the highest size ImageCapture offers (Chromium only). */
export async function takePhoto(track: MediaStreamTrack): Promise<Blob> {
  if (ImageCaptureClass === undefined) throw new Error('ImageCapture unsupported');
  const capture = new ImageCaptureClass(track);
  const { imageWidth, imageHeight } = await capture.getPhotoCapabilities();
  return capture.takePhoto({
    ...(imageWidth && { imageWidth: imageWidth.max }),
    ...(imageHeight && { imageHeight: imageHeight.max }),
  });
}

/**
 * The in-app camera for a spike page: `start` opens it, `stop` (or leaving the page) releases
 * it, and `video` is the ref for the live preview element.
 */
export function useCamera() {
  const [camera, setCamera] = useState<OpenCamera>();
  const video = useRef<HTMLVideoElement>(null);

  useEffect(
    () => () => {
      camera?.stream.getTracks().forEach((track) => {
        track.stop();
      });
    },
    [camera],
  );

  useEffect(() => {
    if (video.current !== null) video.current.srcObject = camera?.stream ?? null;
  }, [camera]);

  return {
    camera,
    video,
    start: async () => {
      setCamera(await openCamera());
    },
    stop: () => {
      setCamera(undefined);
    },
  };
}
