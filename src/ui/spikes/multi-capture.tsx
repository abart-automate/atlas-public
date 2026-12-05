/**
 * Spike C2, multi-capture: how fast a technician can shoot several photos in a row with the
 * phone's camera app ("Take another" loop through the file input) and with the in-app camera
 * (continuous capture). Every shot is written to IndexedDB straight away and read back, to
 * confirm nothing waits in memory.
 *
 * @packageDocumentation
 */
import { IonButton } from '@ionic/react';
import { useRef, useState, type ChangeEvent } from 'react';
import { grabFrame, useCamera } from './camera.ts';
import { ResultsPanel, type ResultRow } from './results-panel.tsx';
import { clearStore, countValues, getValue, putValue } from './spike-db.ts';
import { errorText } from './spike-utils.ts';

/** Shots taken by the automatic burst. */
const BURST_SHOTS = 10;

/** Timing of one capture loop, kept per method. */
interface LoopClock {
  firstAt: number;
  lastAt: number;
  shots: number;
}

/** The multi-capture spike page. */
export default function MultiCaptureSpike() {
  const [rows, setRows] = useState<ResultRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [stored, setStored] = useState<number>();
  const { camera, video, start, stop } = useCamera();
  const fileInput = useRef<HTMLInputElement>(null);
  const clocks = useRef(new Map<string, LoopClock>());

  /**
   * Writes one shot to IndexedDB, reads it back and records the timing. `startedAt` is when
   * the loop began for this shot (the tap that opened the camera, or the shutter).
   */
  const save = async (method: string, blob: Blob, startedAt: number) => {
    const now = performance.now();
    const clock = clocks.current.get(method) ?? { firstAt: startedAt, lastAt: startedAt, shots: 0 };
    clock.shots += 1;
    const sinceLastMs = now - clock.lastAt;
    clock.lastAt = now;
    clocks.current.set(method, clock);
    const key = `${method}-${String(Date.now())}-${String(clock.shots)}`;
    try {
      const writeStart = performance.now();
      await putValue('captures', key, blob);
      const writeMs = performance.now() - writeStart;
      const back = await getValue('captures', key);
      const minutes = (now - clock.firstAt) / 60_000;
      setRows((previous) => [
        ...previous,
        {
          method,
          shot: clock.shots,
          kb: Math.round(blob.size / 1024),
          sinceLastMs: Math.round(sinceLastMs),
          writeMs: Math.round(writeMs),
          verified: back instanceof Blob && back.size === blob.size,
          perMinute: minutes > 0 ? Math.round((clock.shots / minutes) * 10) / 10 : null,
        },
      ]);
      setStored(await countValues('captures'));
    } catch (error) {
      setRows((previous) => [...previous, { method, shot: clock.shots, note: errorText(error) }]);
    }
  };

  // --- Phone camera, "Take another" loop ---

  const tappedAt = useRef(0);
  const fileShots = clocks.current.get('file-input')?.shots ?? 0;

  const openPhoneCamera = () => {
    tappedAt.current = performance.now();
    fileInput.current?.click();
  };

  const onFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    input.value = '';
    if (file !== undefined) await save('file-input', file, tappedAt.current);
  };

  // --- In-app camera, continuous ---

  const shoot = async (method: string) => {
    if (video.current === null) return;
    const startedAt = performance.now();
    await save(method, await grabFrame(video.current), startedAt);
  };

  const run = async (task: () => Promise<void>) => {
    setBusy(true);
    try {
      await task();
    } catch (error) {
      setRows((previous) => [...previous, { method: 'in-app', note: errorText(error) }]);
    } finally {
      setBusy(false);
    }
  };

  const burst = async () => {
    for (let shot = 0; shot < BURST_SHOTS; shot += 1) await shoot('in-app-burst');
  };

  return (
    <>
      <section className="spike-section">
        <h2>1. Phone camera, &ldquo;Take another&rdquo;</h2>
        <p>
          Shoot 10 photos in a row as fast as is realistic: take a photo, accept it, then tap
          &ldquo;Take another&rdquo;. Shots per minute counts from the first tap.
        </p>
        <input
          ref={fileInput}
          type="file"
          accept="image/*"
          capture="environment"
          hidden
          onChange={(event) => void onFile(event)}
        />
        <IonButton onClick={openPhoneCamera}>
          {fileShots === 0 ? 'Take photo' : `Take another (${String(fileShots)} so far)`}
        </IonButton>
      </section>

      <section className="spike-section">
        <h2>2. In-app camera, continuous</h2>
        <p>
          Tap the shutter 10 times as fast as is realistic, then run the automatic burst of{' '}
          {BURST_SHOTS} for the maximum rate.
        </p>
        {camera === undefined ? (
          <IonButton
            onClick={() =>
              void run(async () => {
                await start();
              })
            }
          >
            Start in-app camera
          </IonButton>
        ) : (
          <>
            <video ref={video} autoPlay playsInline muted />
            <IonButton disabled={busy} onClick={() => void run(() => shoot('in-app-tap'))}>
              Shutter
            </IonButton>
            <IonButton disabled={busy} fill="outline" onClick={() => void run(burst)}>
              Burst {BURST_SHOTS}
            </IonButton>
            <IonButton fill="clear" onClick={stop}>
              Stop
            </IonButton>
          </>
        )}
      </section>

      <p>
        Shots stored in IndexedDB: {stored ?? '–'}{' '}
        <IonButton
          size="small"
          fill="clear"
          color="danger"
          onClick={() =>
            void clearStore('captures').then(() => {
              setStored(0);
            })
          }
        >
          Delete stored shots
        </IonButton>
      </p>

      <ResultsPanel
        spike="multi-capture"
        rows={rows}
        extra={camera?.details ?? {}}
        onClear={() => {
          setRows([]);
          clocks.current.clear();
        }}
      />
    </>
  );
}
