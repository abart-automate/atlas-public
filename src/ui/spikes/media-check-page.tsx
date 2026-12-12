/**
 * Phase 3 media device check (E2): pick photos, videos and audio from Photos or Files, take
 * photos with the phone camera (Full-res, then "Take another") or with the in-app camera (Rapid),
 * or record a video or a voice note in the app; each is saved through the real
 * media pipeline into a database of its own and compared with its source.
 *
 * @packageDocumentation
 */
import { IonButton, IonNote } from '@ionic/react';
import { useEffect, useRef, useState } from 'react';
import { startCamera, type CameraShooter } from '../media/camera-device.ts';
import { CameraControls } from '../media/camera-controls.ts';
import type { ClipKind } from '../media/clip-recording.ts';
import { CameraControlBar } from './camera-control-bar.tsx';
import { startBrowserRecorder, videoRecorder } from '../media/media-recorders.ts';
import { MAX_PENDING_SHOTS } from '../media/rapid-capture.ts';
import {
  clearMediaCheck,
  importAndVerify,
  startClipCheck,
  startFullResCheck,
  startRapidCheck,
  type ClipCheck,
  type FullResCheck,
  type RapidCheck,
  verifyAfterRelaunch,
} from './media-check.ts';
import { MediaScaleSection } from './media-scale-section.tsx';
import { ResultsPanel, type ResultRow } from './results-panel.tsx';
import { errorText } from './spike-utils.ts';

/** Props for {@link RapidSection}. */
interface RapidSectionProps {
  /** Adds a result row. */
  onRow: (row: ResultRow) => void;
  /** Told when the camera starts and stops, so Clear can wait for it. */
  onRunning: (running: boolean) => void;
}

/** Rapid capture: the in-app camera with a live preview and a shutter that never waits long. */
function RapidSection({ onRow, onRunning }: RapidSectionProps) {
  const preview = useRef<HTMLVideoElement>(null);
  const [session, setSession] = useState<{ camera: CameraShooter; check: RapidCheck }>();
  const [pending, setPending] = useState(0);
  const [note, setNote] = useState('');

  // Leaving the page releases the camera once the waiting shots are saved.
  useEffect(
    () => () => {
      if (session === undefined) return;
      session.camera.stop();
      void session.check.close();
    },
    [session],
  );

  const start = async () => {
    if (preview.current === null) return;
    setNote('Starting camera…');
    const camera = await startCamera(preview.current);
    try {
      const check = await startRapidCheck(camera);
      setSession({ camera, check });
      onRunning(true);
      setNote(
        `Camera on; shots are taken as ${camera.method === 'photo' ? 'still photos' : 'video frames'}.`,
      );
      onRow({ mode: 'rapid', file: 'camera', details: JSON.stringify(camera.details) });
    } catch (error) {
      camera.stop();
      throw error;
    }
  };

  const shutter = () => {
    if (session === undefined || !session.check.canShoot()) return;
    setPending((n) => n + 1);
    session.check
      .shoot()
      .then(onRow)
      .catch((error: unknown) => {
        setNote(`Shot failed: ${errorText(error)}`);
      })
      .finally(() => {
        setPending((n) => n - 1);
      });
  };

  const stop = async () => {
    if (session === undefined) return;
    setNote('Saving the last shots…');
    await session.check.close();
    session.camera.stop();
    setSession(undefined);
    onRunning(false);
    setNote('Camera off.');
  };

  return (
    <section className="spike-section">
      <p>
        Rapid (the default): start the in-app camera and tap the shutter as fast as you like. Each
        shot is saved in the background, in order; the shutter waits only when{' '}
        {String(MAX_PENDING_SHOTS)} shots are still being saved.
      </p>
      <video ref={preview} autoPlay playsInline muted hidden={session === undefined} />
      {session === undefined ? (
        <IonButton
          onClick={() => {
            start().catch((error: unknown) => {
              setNote(`Camera failed: ${errorText(error)}`);
            });
          }}
        >
          Start camera (Rapid)
        </IonButton>
      ) : (
        <>
          <CameraControlBar controls={session.camera.controls} onError={setNote} />
          <IonButton disabled={pending >= MAX_PENDING_SHOTS} onClick={shutter}>
            Shutter
          </IonButton>
          <IonButton fill="outline" onClick={() => void stop()}>
            Stop camera
          </IonButton>
        </>
      )}
      <IonNote>
        {note}
        {pending > 0 && ` Saving ${String(pending)}…`}
      </IonNote>
    </section>
  );
}

/** Props for {@link ClipSection}. */
interface ClipSectionProps extends RapidSectionProps {
  readonly kind: ClipKind;
}

/** What each recording section says. */
const CLIP_TEXT = {
  audio: {
    intro: 'Voice note: record a few seconds, then stop to save it.',
    record: 'Record audio',
    opening: 'Opening the microphone…',
  },
  video: {
    intro: 'Video (1080p, 5 Mbit/s): record about 10 seconds, then stop to save it.',
    record: 'Record video (in app)',
    opening: 'Opening the camera…',
  },
} as const;

/** Recording a voice note or a video: record, then stop to save it (or cancel). */
function ClipSection({ kind, onRow, onRunning }: ClipSectionProps) {
  const preview = useRef<HTMLVideoElement>(null);
  const text = CLIP_TEXT[kind];
  const [check, setCheck] = useState<ClipCheck>();
  const [controls, setControls] = useState<CameraControls>();
  const [busy, setBusy] = useState(false);
  const [startedAt, setStartedAt] = useState(0);
  const [seconds, setSeconds] = useState(0);
  const [note, setNote] = useState('');

  // The running time while recording.
  useEffect(() => {
    if (check === undefined) return;
    const timer = setInterval(() => {
      setSeconds(Math.floor((performance.now() - startedAt) / 1000));
    }, 500);
    return () => {
      clearInterval(timer);
    };
  }, [check, startedAt]);
  // A recording left running when the page closes is thrown away.
  const live = useRef<ClipCheck>(undefined);
  useEffect(
    () => () => {
      live.current?.cancel();
    },
    [],
  );

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    try {
      await action();
    } catch (error) {
      setNote(`Recording failed: ${errorText(error)}`);
    } finally {
      setBusy(false);
    }
  };

  const record = () =>
    run(async () => {
      setNote(text.opening);
      const element = preview.current;
      const started = await startClipCheck(
        kind,
        kind === 'video' && element !== null
          ? videoRecorder(element, (stream) => {
              const [track] = stream.getVideoTracks();
              if (track !== undefined) setControls(new CameraControls(track));
            })
          : startBrowserRecorder,
      );
      live.current = started;
      setCheck(started);
      setStartedAt(performance.now());
      setSeconds(0);
      onRunning(true);
      setNote('Recording.');
    });

  const finish = (save: boolean) =>
    run(async () => {
      if (check === undefined) return;
      live.current = undefined;
      setCheck(undefined);
      setControls(undefined);
      onRunning(false);
      if (save) {
        setNote('Saving…');
        onRow(await check.stop());
        setNote('Saved.');
      } else {
        check.cancel();
        setNote('Cancelled.');
      }
    });

  return (
    <section className="spike-section">
      <p>{text.intro}</p>
      {kind === 'video' && (
        <video ref={preview} autoPlay playsInline muted hidden={check === undefined} />
      )}
      {check === undefined ? (
        <IonButton disabled={busy} onClick={() => void record()}>
          {text.record}
        </IonButton>
      ) : (
        <>
          {controls !== undefined && <CameraControlBar controls={controls} onError={setNote} />}
          <IonButton disabled={busy} onClick={() => void finish(true)}>
            Stop and save
          </IonButton>
          <IonButton disabled={busy} fill="outline" onClick={() => void finish(false)}>
            Cancel recording
          </IonButton>
        </>
      )}
      <IonNote>
        {note}
        {check !== undefined && ` ${String(seconds)} s`}
      </IonNote>
    </section>
  );
}

/** The media device-check page. */
export default function MediaCheck() {
  const input = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const [fullRes, setFullRes] = useState<FullResCheck>();
  /** Bumped after Clear, so a new capture session opens on the new database. */
  const [generation, setGeneration] = useState(0);
  const [shots, setShots] = useState(0);
  const [rows, setRows] = useState<ResultRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [rapidOn, setRapidOn] = useState(false);
  const [audioOn, setAudioOn] = useState(false);
  const [videoOn, setVideoOn] = useState(false);
  const [status, setStatus] = useState('');

  // The capture session opens with the page, not on the tap: Safari opens the camera only when
  // the input is clicked straight from the tap, with no waiting in between.
  useEffect(() => {
    let live = true;
    let session: FullResCheck | undefined;
    startFullResCheck()
      .then((started) => {
        if (live) {
          session = started;
          setFullRes(started);
        } else started.close();
      })
      .catch((error: unknown) => {
        if (live) setStatus(`Camera session failed: ${errorText(error)}`);
      });
    return () => {
      live = false;
      session?.close();
    };
  }, [generation]);

  const act = async (label: string, action: () => Promise<void>) => {
    setBusy(true);
    setStatus(`${label}…`);
    try {
      await action();
      setStatus(`${label}: done.`);
    } catch (error) {
      setStatus(`${label} failed: ${errorText(error)}`);
    } finally {
      setBusy(false);
    }
  };

  const picked = (files: FileList | null) => {
    const list = [...(files ?? [])];
    if (input.current !== null) input.current.value = '';
    if (list.length === 0) return;
    void act(`Import ${String(list.length)}`, async () => {
      const result = await importAndVerify(list);
      setRows((previous) => [...previous, ...result]);
    });
  };

  const shot = (files: FileList | null) => {
    const list = [...(files ?? [])];
    if (camera.current !== null) camera.current.value = '';
    if (list.length === 0 || fullRes === undefined) return;
    void act('Save shot', async () => {
      const result = await fullRes.shoot(list);
      setRows((previous) => [...previous, ...result]);
      setShots((n) => n + result.length);
    });
  };

  return (
    <>
      <section className="spike-section">
        <p>
          Pick many photos and videos (and audio from Files), or take photos with the phone camera
          (Full-res) and keep tapping <strong>Take another</strong>. Rapid capture is below. Each is
          saved as the app saves it, then read back: <code>sameBytes</code> must be true for every
          file.
        </p>
        <input
          ref={input}
          type="file"
          multiple
          accept="image/*,video/*,audio/*"
          hidden
          aria-label="Import media files"
          onChange={(event) => {
            picked(event.target.files);
          }}
        />
        <IonButton disabled={busy} onClick={() => input.current?.click()}>
          Import media
        </IonButton>
        <input
          ref={camera}
          type="file"
          capture="environment"
          accept={fullRes?.accept}
          hidden
          aria-label="Take a photo"
          onChange={(event) => {
            shot(event.target.files);
          }}
        />
        <IonButton disabled={busy || fullRes === undefined} onClick={() => camera.current?.click()}>
          {shots === 0 ? 'Take photo (Full-res)' : 'Take another'}
        </IonButton>
        <IonButton
          // Clear waits for the Full-res session, so it never deletes the database under it.
          disabled={busy || rapidOn || audioOn || videoOn || fullRes === undefined}
          fill="outline"
          onClick={() =>
            void act('Clear', async () => {
              fullRes?.close();
              setFullRes(undefined);
              setShots(0);
              await clearMediaCheck();
              setGeneration((n) => n + 1);
              setRows([]);
            })
          }
        >
          Clear check data
        </IonButton>
        <IonButton
          disabled={busy}
          fill="outline"
          onClick={() =>
            void act('Check after relaunch', async () => {
              const result = await verifyAfterRelaunch();
              setRows((previous) => [...previous, ...result]);
            })
          }
        >
          Check after relaunch
        </IonButton>
        <IonNote>{status}</IonNote>
      </section>
      <RapidSection
        key={generation}
        onRow={(row) => {
          setRows((previous) => [...previous, row]);
        }}
        onRunning={setRapidOn}
      />
      <ClipSection
        key={`video-${String(generation)}`}
        kind="video"
        onRow={(row) => {
          setRows((previous) => [...previous, row]);
        }}
        onRunning={setVideoOn}
      />
      <ClipSection
        key={`audio-${String(generation)}`}
        kind="audio"
        onRow={(row) => {
          setRows((previous) => [...previous, row]);
        }}
        onRunning={setAudioOn}
      />
      <MediaScaleSection
        onRow={(row) => {
          setRows((previous) => [...previous, row]);
        }}
      />
      <ResultsPanel
        spike="media"
        rows={rows}
        onClear={() => {
          setRows([]);
        }}
      />
    </>
  );
}
