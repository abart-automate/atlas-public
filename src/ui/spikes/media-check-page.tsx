/**
 * Phase 3 media device check (E2): pick photos, videos and audio from Photos or Files, or take
 * photos with the phone camera (Full-res, then "Take another"); each is saved through the real
 * media pipeline into a database of its own and compared with its source.
 *
 * @packageDocumentation
 */
import { IonButton, IonNote } from '@ionic/react';
import { useEffect, useRef, useState } from 'react';
import {
  clearMediaCheck,
  importAndVerify,
  startFullResCheck,
  type FullResCheck,
} from './media-check.ts';
import { ResultsPanel, type ResultRow } from './results-panel.tsx';
import { errorText } from './spike-utils.ts';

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
        setStatus(`Camera session failed: ${errorText(error)}`);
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
          and keep tapping <strong>Take another</strong>. Each is saved as the app saves it, then
          read back: <code>sameBytes</code> must be true for every file.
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
          disabled={busy}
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
        <IonNote>{status}</IonNote>
      </section>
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
