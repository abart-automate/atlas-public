/**
 * The Phase 4 export device check (F2), at `#/spike/export`: seeds a full-size project in a
 * database of its own, exports it as staged ZIP parts, clears it, imports the parts back and
 * checks every record, media row and file. Each step's time is logged as it finishes, and the
 * step reached is saved, so a run that iOS ends still shows how far it got when reopened. JS
 * memory is sampled where the browser exposes it (Chromium); on iPhone read the peak from Safari
 * Web Inspector while it runs.
 *
 * @packageDocumentation
 */
import { IonButton, IonLabel, IonNote, IonSegment, IonSegmentButton } from '@ionic/react';
import { useRef, useState } from 'react';
import { uuidv7 } from 'uuidv7';
import {
  clearCheckProject,
  deleteCheckDatabase,
  exportCheck,
  FULL_CHECK,
  importCheck,
  openCheckDatabase,
  QUICK_CHECK,
  seedCheck,
  verifyCheck,
  type CheckSize,
} from './export-check.ts';
import { ResultsPanel, type ResultRow } from './results-panel.tsx';
import { SpikeLog } from './spike-log.ts';
import { errorText, toMB } from './spike-utils.ts';

const SIZES: Readonly<Record<'quick' | 'full', CheckSize>> = {
  quick: QUICK_CHECK,
  full: FULL_CHECK,
};

/** JS heap in use (Chromium only), in MB; `null` elsewhere. */
function heapMB(): number | null {
  const memory = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
  return memory ? toMB(memory.usedJSHeapSize) : null;
}

/** The export device check page. */
export default function ExportCheckPage() {
  const [log] = useState(() => new SpikeLog('export'));
  const [rows, setRows] = useState<ResultRow[]>(() => {
    const saved = log.rows();
    const unfinished = log.takeUnfinished();
    if (unfinished === undefined) return saved;
    const next = [
      ...saved,
      {
        action: 'interrupted',
        lastStep: unfinished.step,
        at: unfinished.at,
        note: 'The page closed or reloaded before this finished (iOS ends a page that runs out of memory)',
      },
    ];
    log.saveRows(next);
    return next;
  });
  const [size, setSize] = useState<'quick' | 'full'>('full');
  const [busy, setBusy] = useState(false);
  const [status, setStatusText] = useState('');
  const peak = useRef<number | null>(null);

  /** Shows `text` and saves it as the step reached ('' when done). */
  const setStatus = (text: string) => {
    setStatusText(text);
    log.step(text === '' ? undefined : text);
  };
  const add = (row: ResultRow) => {
    setRows((previous) => {
      const next = [...previous, row];
      log.saveRows(next);
      return next;
    });
  };

  const run = async () => {
    const chosen = SIZES[size];
    setBusy(true);
    peak.current = heapMB();
    const sampler = setInterval(() => {
      const heap = heapMB();
      if (heap !== null && heap > (peak.current ?? 0)) peak.current = heap;
    }, 250);
    const started = performance.now();
    let step = 'start';
    try {
      const estimate = await navigator.storage.estimate().catch(() => undefined);
      add({
        action: 'start',
        size,
        devices: chosen.devices,
        photos: chosen.devices * chosen.photosPerDevice,
        partMB: toMB(chosen.partBytes),
        quotaMB: estimate?.quota === undefined ? null : toMB(estimate.quota),
        persisted: (await navigator.storage.persisted().catch(() => undefined)) ?? null,
      });
      await deleteCheckDatabase();
      const { db, repository } = openCheckDatabase();
      try {
        step = 'seed';
        const seeded = await seedCheck(db, repository, chosen, (devices) => {
          setStatus(`Seeding: ${String(devices)} of ${String(chosen.devices)} devices…`);
        });
        add({ action: 'seed', mb: toMB(seeded.bytes), ms: seeded.ms, heapMB: heapMB() });

        step = 'export';
        const { ms, exported } = await exportCheck(db, chosen, uuidv7(), (progress) => {
          setStatus(
            `Exporting part ${String(progress.part)}: ${String(progress.files)} files, ` +
              `${String(toMB(progress.bytes))} MB…`,
          );
        });
        add({
          action: 'export',
          parts: exported.parts.length,
          mb: toMB(exported.parts.reduce((sum, part) => sum + part.blob.size, 0)),
          missing: exported.missing.length,
          ms,
          heapMB: heapMB(),
        });

        step = 'clear';
        setStatus('Clearing the project (parts stay)…');
        const clearStarted = performance.now();
        await clearCheckProject(db);
        add({ action: 'clear', ms: Math.round(performance.now() - clearStarted) });

        step = 'import';
        setStatus('Reading parts…');
        let stageStarted = performance.now();
        /** Logs every quarter of a stage's bytes (ms from the stage's start), and shows progress. */
        const quarters = (stage: string, doing: string) => {
          let quarter = 0;
          return (progress: { readonly bytes: number; readonly total: number }) => {
            const reached = Math.floor((4 * progress.bytes) / Math.max(1, progress.total));
            if (reached > quarter) {
              quarter = reached;
              add({
                action: `import ${stage} ${String(25 * reached)}%`,
                mb: toMB(progress.bytes),
                ms: Math.round(performance.now() - stageStarted),
              });
            }
            setStatus(
              `${doing}: ${String(toMB(progress.bytes))} of ${String(toMB(progress.total))} MB…`,
            );
          };
        };
        const imported = await importCheck(
          db,
          repository,
          exported,
          quarters('read', 'Reading parts'),
          (stage, ms) => {
            add({ action: `import ${stage} done`, ms });
            stageStarted = performance.now();
            setStatus(stage === 'read' ? 'Dry run…' : stage === 'dry run' ? 'Applying…' : '');
          },
          quarters('apply', 'Storing files'),
        );
        add({
          action: 'import',
          newRecords: imported.newRecords,
          mediaAdded: imported.mediaAdded,
          readMs: imported.readMs,
          dryRunMs: imported.dryRunMs,
          applyMs: imported.applyMs,
          heapMB: heapMB(),
        });

        step = 'verify';
        const verified = await verifyCheck(db, chosen, (files) => {
          setStatus(`Checking files: ${String(files)}…`);
        });
        add({
          action: 'verify',
          records: verified.records,
          media: verified.media,
          files: verified.files,
          ok: verified.problems.length === 0,
          note: verified.problems.join('; '),
          ms: verified.ms,
        });
      } finally {
        db.close();
      }
      add({
        action: 'done',
        ms: Math.round(performance.now() - started),
        peakHeapMB: peak.current,
      });
    } catch (error) {
      add({ action: step, note: errorText(error), peakHeapMB: peak.current });
    } finally {
      clearInterval(sampler);
      setStatus('');
      setBusy(false);
    }
  };

  const clearAll = async () => {
    setBusy(true);
    try {
      await deleteCheckDatabase();
      add({ action: 'delete check data' });
    } catch (error) {
      add({ action: 'delete check data', note: errorText(error) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <section className="spike-section">
        <h2>Export, clear, import, check</h2>
        <p>
          Seeds a project in a database of its own (the app’s data is not touched), exports it as
          ZIP parts staged on the phone, deletes the project, imports the parts and checks every
          record, media row and file. Full size: 1,000 devices, 10,000 photos (1,000 at 2 MB), about
          2 GB, twice over while parts and imported files both exist. Turn on Airplane Mode first.
        </p>
        <IonSegment
          value={size}
          onIonChange={(event) => {
            setSize(event.detail.value === 'quick' ? 'quick' : 'full');
          }}
        >
          <IonSegmentButton value="full">
            <IonLabel>Full (≈ 2 GB)</IonLabel>
          </IonSegmentButton>
          <IonSegmentButton value="quick">
            <IonLabel>Quick (≈ 200 MB)</IonLabel>
          </IonSegmentButton>
        </IonSegment>
        <IonButton disabled={busy} onClick={() => void run()}>
          Run the check
        </IonButton>
        <IonButton disabled={busy} fill="clear" color="danger" onClick={() => void clearAll()}>
          Delete check data
        </IonButton>
        {status !== '' && <IonNote>{status}</IonNote>}
      </section>

      <ResultsPanel
        spike="export"
        rows={rows}
        extra={{ running: busy, currentStep: status }}
        onClear={() => {
          setRows([]);
          log.clear();
        }}
      />
    </>
  );
}
