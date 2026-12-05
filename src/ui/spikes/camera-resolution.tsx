/**
 * Spike C1, camera resolution: compares a photo from the phone's own camera app (file input
 * with `capture`) with photos from an in-app camera (`getUserMedia` at the highest resolution
 * the camera reports). Records pixel size, file size and time per shot for each.
 *
 * @packageDocumentation
 */
import { IonButton, IonNote } from '@ionic/react';
import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { ResultsPanel, type ResultRow } from './results-panel.tsx';

/** The parts of Chromium's `ImageCapture` this spike uses; it is not in TypeScript's DOM types. */
interface ImageCaptureApi {
  getPhotoCapabilities(): Promise<{ imageWidth?: { max: number }; imageHeight?: { max: number } }>;
  takePhoto(settings?: { imageWidth?: number; imageHeight?: number }): Promise<Blob>;
}
type ImageCaptureConstructor = new (track: MediaStreamTrack) => ImageCaptureApi;

/** `ImageCapture`, present in Chromium (e.g. Chrome on Android) and missing in Safari. */
const ImageCaptureClass = (globalThis as { ImageCapture?: ImageCaptureConstructor }).ImageCapture;

/** JPEG quality for frames grabbed from the video stream. */
const FRAME_JPEG_QUALITY = 0.92;

/** Asks for far more than any phone camera offers, so the browser picks its highest mode. */
const MAX_VIDEO_CONSTRAINTS: MediaTrackConstraints = {
  facingMode: { ideal: 'environment' },
  width: { ideal: 8192 },
  height: { ideal: 8192 },
};

/** Decoded pixel size of an image file, honouring its EXIF orientation. */
async function imageSize(blob: Blob): Promise<{ width: number; height: number }> {
  try {
    const bitmap = await createImageBitmap(blob);
    const size = { width: bitmap.width, height: bitmap.height };
    bitmap.close();
    return size;
  } catch {
    // Some browsers cannot decode every format (e.g. HEIC) with createImageBitmap.
    const url = URL.createObjectURL(blob);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      return { width: img.naturalWidth, height: img.naturalHeight };
    } finally {
      URL.revokeObjectURL(url);
    }
  }
}

/** Builds a result row for one captured image. */
async function measure(method: string, blob: Blob, ms: number, note = ''): Promise<ResultRow> {
  const { width, height } = await imageSize(blob).catch(() => ({ width: 0, height: 0 }));
  return {
    method,
    width,
    height,
    megapixels: Math.round((width * height) / 100_000) / 10,
    kb: Math.round(blob.size / 1024),
    type: blob.type,
    ms: Math.round(ms),
    note,
  };
}

/** Describes an error for a result row. */
function errorText(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}

/** The camera-resolution spike page. */
export default function CameraResolutionSpike() {
  const [rows, setRows] = useState<ResultRow[]>([]);
  const [stream, setStream] = useState<MediaStream>();
  const [camera, setCamera] = useState<Record<string, unknown>>({});
  const [busy, setBusy] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const fileTappedAt = useRef(0);

  const add = (row: ResultRow) => {
    setRows((previous) => [...previous, row]);
  };

  // Stop the camera when the stream is replaced or the page closes.
  useEffect(
    () => () => {
      stream?.getTracks().forEach((track) => {
        track.stop();
      });
    },
    [stream],
  );

  useEffect(() => {
    if (video.current !== null) video.current.srcObject = stream ?? null;
  }, [stream]);

  // --- Phone camera via file input ---

  const openPhoneCamera = () => {
    fileTappedAt.current = performance.now();
    fileInput.current?.click();
  };

  const onFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const ms = performance.now() - fileTappedAt.current;
    const input = event.currentTarget;
    const file = input.files?.[0];
    input.value = ''; // allow the next shot to fire change again
    if (file === undefined) return;
    add(await measure('file-input', file, ms, file.name));
  };

  // --- In-app camera via getUserMedia ---

  const startCamera = async () => {
    try {
      const next = await navigator.mediaDevices.getUserMedia({
        video: MAX_VIDEO_CONSTRAINTS,
        audio: false,
      });
      const [track] = next.getVideoTracks();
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
      const photo = ImageCaptureClass
        ? await new ImageCaptureClass(track).getPhotoCapabilities().catch(errorText)
        : 'ImageCapture unsupported';
      // Device and group IDs identify the camera to this site; the write-up does not need them.
      const settings: Partial<MediaTrackSettings> = { ...track.getSettings() };
      delete settings.deviceId;
      delete settings.groupId;
      setCamera({
        cameraLabel: track.label,
        trackSettings: settings,
        trackCapabilities: capabilities,
        photoCapabilities: photo,
      });
      setStream(next);
    } catch (error) {
      add({ method: 'getUserMedia', note: errorText(error) });
    }
  };

  const stopCamera = () => {
    setStream(undefined);
  };

  const grabFrame = async () => {
    const element = video.current;
    if (element === null || element.videoWidth === 0) return;
    setBusy(true);
    const started = performance.now();
    try {
      const canvas = document.createElement('canvas');
      canvas.width = element.videoWidth;
      canvas.height = element.videoHeight;
      canvas.getContext('2d')?.drawImage(element, 0, 0);
      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (result) => {
            if (result === null) reject(new Error('toBlob returned null'));
            else resolve(result);
          },
          'image/jpeg',
          FRAME_JPEG_QUALITY,
        );
      });
      add(await measure('video-frame', blob, performance.now() - started));
    } catch (error) {
      add({ method: 'video-frame', note: errorText(error) });
    } finally {
      setBusy(false);
    }
  };

  const takePhoto = async () => {
    const track = stream?.getVideoTracks()[0];
    if (track === undefined || ImageCaptureClass === undefined) return;
    setBusy(true);
    const started = performance.now();
    try {
      const capture = new ImageCaptureClass(track);
      const { imageWidth, imageHeight } = await capture.getPhotoCapabilities();
      const blob = await capture.takePhoto({
        ...(imageWidth && { imageWidth: imageWidth.max }),
        ...(imageHeight && { imageHeight: imageHeight.max }),
      });
      add(await measure('image-capture', blob, performance.now() - started));
    } catch (error) {
      add({ method: 'image-capture', note: errorText(error) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <section className="spike-section">
        <h2>1. Phone camera (file input)</h2>
        <p>
          Opens the phone&apos;s camera app. Time includes framing and pressing the shutter, so
          shoot promptly. Take 3–5 shots.
        </p>
        <input
          ref={fileInput}
          type="file"
          accept="image/*"
          capture="environment"
          hidden
          onChange={(event) => void onFile(event)}
        />
        <IonButton onClick={openPhoneCamera}>Take photo with phone camera</IonButton>
      </section>

      <section className="spike-section">
        <h2>2. In-app camera (getUserMedia)</h2>
        <p>Grab 3–5 frames; on Android also try &ldquo;Take photo&rdquo;.</p>
        {stream === undefined ? (
          <IonButton onClick={() => void startCamera()}>Start in-app camera</IonButton>
        ) : (
          <>
            <video ref={video} autoPlay playsInline muted />
            <IonButton disabled={busy} onClick={() => void grabFrame()}>
              Grab frame
            </IonButton>
            {ImageCaptureClass ? (
              <IonButton disabled={busy} onClick={() => void takePhoto()}>
                Take photo (ImageCapture)
              </IonButton>
            ) : (
              <IonNote>ImageCapture is not supported in this browser.</IonNote>
            )}
            <IonButton fill="clear" onClick={stopCamera}>
              Stop
            </IonButton>
          </>
        )}
      </section>

      <ResultsPanel
        spike="camera-resolution"
        rows={rows}
        extra={camera}
        onClear={() => {
          setRows([]);
        }}
      />
    </>
  );
}
