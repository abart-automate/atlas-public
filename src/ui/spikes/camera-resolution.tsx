/**
 * Spike C1, camera resolution: compares a photo from the phone's own camera app (file input
 * with `capture`) with photos from an in-app camera (`getUserMedia` at the highest resolution
 * the camera reports). Records pixel size, file size and time per shot for each.
 *
 * @packageDocumentation
 */
import { IonButton, IonNote } from '@ionic/react';
import { useRef, useState, type ChangeEvent } from 'react';
import { grabFrame, ImageCaptureClass, takePhoto, useCamera } from './camera.ts';
import { ResultsPanel, type ResultRow } from './results-panel.tsx';
import { errorText, imageSize } from './spike-utils.ts';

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

/** The camera-resolution spike page. */
export default function CameraResolutionSpike() {
  const [rows, setRows] = useState<ResultRow[]>([]);
  const [busy, setBusy] = useState(false);
  const { camera, video, start, stop } = useCamera();
  const fileInput = useRef<HTMLInputElement>(null);
  const fileTappedAt = useRef(0);

  const add = (row: ResultRow) => {
    setRows((previous) => [...previous, row]);
  };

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

  const startCamera = async () => {
    try {
      await start();
    } catch (error) {
      add({ method: 'getUserMedia', note: errorText(error) });
    }
  };

  /** Times one in-app capture and records it. */
  const capture = async (method: string, shoot: () => Promise<Blob>) => {
    setBusy(true);
    const started = performance.now();
    try {
      const blob = await shoot();
      add(await measure(method, blob, performance.now() - started));
    } catch (error) {
      add({ method, note: errorText(error) });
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
        {camera === undefined ? (
          <IonButton onClick={() => void startCamera()}>Start in-app camera</IonButton>
        ) : (
          <>
            <video ref={video} autoPlay playsInline muted />
            <IonButton
              disabled={busy}
              onClick={() =>
                void capture('video-frame', async () => {
                  if (video.current === null) throw new Error('No preview');
                  return grabFrame(video.current);
                })
              }
            >
              Grab frame
            </IonButton>
            {ImageCaptureClass ? (
              <IonButton
                disabled={busy}
                onClick={() => void capture('image-capture', () => takePhoto(camera.track))}
              >
                Take photo (ImageCapture)
              </IonButton>
            ) : (
              <IonNote>ImageCapture is not supported in this browser.</IonNote>
            )}
            <IonButton fill="clear" onClick={stop}>
              Stop
            </IonButton>
          </>
        )}
      </section>

      <ResultsPanel
        spike="camera-resolution"
        rows={rows}
        extra={camera?.details ?? {}}
        onClear={() => {
          setRows([]);
        }}
      />
    </>
  );
}
