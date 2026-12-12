/**
 * Phase 3 media device check (E2): pick photos, videos and audio from Photos or Files; each is
 * saved through the real media pipeline into a database of its own and compared with its source.
 *
 * @packageDocumentation
 */
import { IonButton, IonNote } from '@ionic/react';
import { useRef, useState } from 'react';
import { clearMediaCheck, importAndVerify } from './media-check.ts';
import { ResultsPanel, type ResultRow } from './results-panel.tsx';
import { errorText } from './spike-utils.ts';

/** The media device-check page. */
export default function MediaCheck() {
  const input = useRef<HTMLInputElement>(null);
  const [rows, setRows] = useState<ResultRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');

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

  return (
    <>
      <section className="spike-section">
        <p>
          Pick many photos and videos (and audio from Files). Each is saved as the app saves it,
          then read back: <code>sameBytes</code> must be true for every file.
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
        <IonButton
          disabled={busy}
          fill="outline"
          onClick={() =>
            void act('Clear', async () => {
              await clearMediaCheck();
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
