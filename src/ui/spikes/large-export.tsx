/**
 * Spike C6, large export: streams test media from IndexedDB into ZIP parts with fflate, then
 * hands each part to the share sheet (or a download). Compares holding each part in memory
 * with staging it in IndexedDB as it is written, and records time, part sizes and JS memory,
 * to choose the export part size. Peak memory of the whole page is read from Safari Web
 * Inspector or Chrome remote debugging while it runs. Rows and the current step are saved as they
 * happen, so a run that iOS ends (out of memory) still shows how far it got when reopened.
 *
 * @packageDocumentation
 */
import { IonButton, IonNote, IonSegment, IonSegmentButton, IonLabel } from '@ionic/react';
import { Zip, ZipPassThrough } from 'fflate';
import { useEffect, useRef, useState } from 'react';
import { ResultsPanel, type ResultRow } from './results-panel.tsx';
import { SpikeLog } from './spike-log.ts';
import { clearStore, getValue, listKeys, putValue } from './spike-db.ts';
import { errorText, incompressibleBytes, MB, shareOrDownload, toMB } from './spike-utils.ts';

/** Size of one test media file, about a large phone photo or a short clip. */
const MEDIA_BYTES = 20 * MB;

/** Size in IndexedDB of one staged piece of output. */
const STAGE_BYTES = 8 * MB;

const DATA_SIZES_MB = [100, 500, 1024, 2048] as const;
const PART_SIZES_MB = [100, 250, 500] as const;

/** Where a part is kept while it is written. */
type Strategy = 'memory' | 'staged';

/** A finished ZIP part, ready to share. */
interface Part {
  name: string;
  blob: Blob;
  files: number;
}

/** JS heap in use (Chromium only), in MB; `null` elsewhere. */
function heapMB(): number | null {
  const memory = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
  return memory ? toMB(memory.usedJSHeapSize) : null;
}

/**
 * Collects a part's output chunks. In memory it keeps them all; staged, it writes them to
 * IndexedDB every {@link STAGE_BYTES} and keeps only the stored blobs, which browsers back by
 * disk rather than memory.
 */
class PartSink {
  private pending: Uint8Array[] = [];
  private pendingBytes = 0;
  private staged: Blob[] = [];
  private stagedCount = 0;
  private writes: Promise<void> = Promise.resolve();
  bytes = 0;

  private readonly strategy: Strategy;
  private readonly prefix: string;

  constructor(strategy: Strategy, prefix: string) {
    this.strategy = strategy;
    this.prefix = prefix;
  }

  push(chunk: Uint8Array): void {
    this.pending.push(chunk);
    this.pendingBytes += chunk.length;
    this.bytes += chunk.length;
    if (this.strategy === 'staged' && this.pendingBytes >= STAGE_BYTES) this.flush();
  }

  private flush(): void {
    if (this.pending.length === 0) return;
    const blob = new Blob(this.pending as BlobPart[]);
    this.pending = [];
    this.pendingBytes = 0;
    const key = `${this.prefix}-${String(this.stagedCount).padStart(5, '0')}`;
    this.stagedCount += 1;
    const index = this.staged.length;
    this.staged.push(blob);
    // Replace the in-memory blob with the stored one once it is written.
    this.writes = this.writes.then(async () => {
      await putValue('export-staging', key, blob);
      const stored = await getValue('export-staging', key);
      if (stored instanceof Blob) this.staged[index] = stored;
    });
  }

  /** Waits for staged writes so memory stays bounded while the export runs. */
  async drain(): Promise<void> {
    await this.writes;
  }

  async finish(type: string): Promise<Blob> {
    if (this.strategy === 'staged') this.flush();
    await this.writes;
    return new Blob(this.strategy === 'staged' ? this.staged : (this.pending as BlobPart[]), {
      type,
    });
  }
}

/** Names of the stored test media files, in order. */
async function mediaNames(): Promise<string[]> {
  return (await listKeys('export-media')).filter((key) => typeof key === 'string');
}

/** The large-export spike page. */
export default function LargeExportSpike() {
  const [log] = useState(() => new SpikeLog('large-export'));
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
  const [mediaKeys, setMediaKeys] = useState<string[]>();
  const [dataMB, setDataMB] = useState<number>(2048);
  const [partMB, setPartMB] = useState<number>(500);
  const [strategy, setStrategy] = useState<Strategy>('staged');
  const [parts, setParts] = useState<Part[]>([]);
  const [busy, setBusy] = useState(false);
  const [status, setStatusText] = useState('');
  /** Shows `text` and saves it as the step reached ('' when done). */
  const setStatus = (text: string) => {
    setStatusText(text);
    log.step(text === '' ? undefined : text);
  };
  const peakHeap = useRef<number | null>(null);

  const add = (row: ResultRow) => {
    setRows((previous) => {
      const next = [...previous, row];
      log.saveRows(next);
      return next;
    });
  };

  useEffect(() => {
    let live = true;
    void mediaNames().then((keys) => {
      if (live) setMediaKeys(keys);
    });
    return () => {
      live = false;
    };
  }, []);

  const sampleHeap = () => {
    const heap = heapMB();
    if (heap !== null && heap > (peakHeap.current ?? 0)) peakHeap.current = heap;
  };

  const generate = async () => {
    setBusy(true);
    const started = performance.now();
    try {
      await clearStore('export-media');
      const count = Math.ceil((dataMB * MB) / MEDIA_BYTES);
      const estimate = await navigator.storage.estimate().catch(() => undefined);
      add({
        action: 'generate start',
        mb: dataMB,
        files: count,
        quotaMB: estimate?.quota === undefined ? null : toMB(estimate.quota),
      });
      for (let index = 0; index < count; index += 1) {
        setStatus(`Writing test media ${String(index + 1)} of ${String(count)}…`);
        const key = `media-${String(index).padStart(4, '0')}.bin`;
        await putValue('export-media', key, new Blob([incompressibleBytes(MEDIA_BYTES, index)]));
      }
      const keys = await mediaNames();
      setMediaKeys(keys);
      add({
        action: 'generate',
        mb: toMB(keys.length * MEDIA_BYTES),
        files: keys.length,
        ms: Math.round(performance.now() - started),
      });
    } catch (error) {
      add({ action: 'generate', note: errorText(error) });
    } finally {
      setStatus('');
      setBusy(false);
    }
  };

  const exportZip = async () => {
    if (!mediaKeys || mediaKeys.length === 0) return;
    setBusy(true);
    setParts([]);
    peakHeap.current = heapMB();
    const started = performance.now();
    const partLimit = partMB * MB;
    const done: Part[] = [];
    try {
      await clearStore('export-staging');
      add({
        action: 'export start',
        strategy,
        partMB,
        mb: toMB(mediaKeys.length * MEDIA_BYTES),
        files: mediaKeys.length,
      });
      let fileIndex = 0;
      while (fileIndex < mediaKeys.length) {
        const partStarted = performance.now();
        const number = done.length + 1;
        const sink = new PartSink(strategy, `part-${String(number)}`);
        // Set from the callback; an object, so the check after zip.end() is not narrowed away.
        const failure: { error?: Error } = {};
        const zip = new Zip((error, chunk) => {
          if (error) failure.error = error;
          else sink.push(chunk);
        });
        let files = 0;
        let partInput = 0;
        // Whole files per part, so each part is a complete ZIP that opens on its own.
        while (fileIndex < mediaKeys.length) {
          const key = mediaKeys[fileIndex];
          const blob = key === undefined ? undefined : await getValue('export-media', key);
          if (!(blob instanceof Blob)) throw new Error(`Missing test media ${key ?? '?'}`);
          if (files > 0 && partInput + blob.size > partLimit) break;
          setStatus(
            `Part ${String(number)}: file ${String(fileIndex + 1)} of ${String(mediaKeys.length)}…`,
          );
          const entry = new ZipPassThrough(key ?? 'unknown.bin');
          zip.add(entry);
          const reader = blob.stream().getReader();
          for (;;) {
            const { done: finished, value } = await reader.read();
            if (finished) break;
            entry.push(value);
            sampleHeap();
          }
          entry.push(new Uint8Array(0), true);
          await sink.drain();
          files += 1;
          partInput += blob.size;
          fileIndex += 1;
        }
        zip.end();
        if (failure.error) throw failure.error;
        const blob = await sink.finish('application/zip');
        sampleHeap();
        const part = { name: `atlas-export-part-${String(number)}.zip`, blob, files };
        done.push(part);
        setParts([...done]);
        add({
          action: `part ${String(number)}`,
          strategy,
          mb: toMB(blob.size),
          files,
          ms: Math.round(performance.now() - partStarted),
          heapMB: heapMB(),
        });
      }
      add({
        action: 'export',
        strategy,
        partMB,
        parts: done.length,
        mb: toMB(done.reduce((sum, part) => sum + part.blob.size, 0)),
        ms: Math.round(performance.now() - started),
        peakHeapMB: peakHeap.current,
      });
    } catch (error) {
      add({ action: 'export', strategy, note: errorText(error), peakHeapMB: peakHeap.current });
    } finally {
      setStatus('');
      setBusy(false);
    }
  };

  const share = async (part: Part) => {
    const started = performance.now();
    setStatus(`Sharing ${part.name}…`);
    try {
      const file = new File([part.blob], part.name, { type: 'application/zip' });
      const result = await shareOrDownload(file);
      add({ action: `deliver ${part.name}`, result, ms: Math.round(performance.now() - started) });
    } catch (error) {
      add({ action: `deliver ${part.name}`, note: errorText(error) });
    } finally {
      setStatus('');
    }
  };

  const deleteAll = async () => {
    setParts([]);
    await clearStore('export-staging');
    await clearStore('export-media');
    setMediaKeys([]);
    add({ action: 'delete', result: 'test media and staged parts deleted' });
  };

  return (
    <>
      <section className="spike-section">
        <h2>1. Test media</h2>
        <p>
          Stored: {mediaKeys ? `${String(toMB(mediaKeys.length * MEDIA_BYTES))} MB` : '…'} in{' '}
          {MEDIA_BYTES / MB} MB files.
        </p>
        <IonSegment
          value={String(dataMB)}
          onIonChange={(event) => {
            setDataMB(Number(event.detail.value));
          }}
        >
          {DATA_SIZES_MB.map((size) => (
            <IonSegmentButton key={size} value={String(size)}>
              <IonLabel>
                {size >= 1024 ? `${String(size / 1024)} GB` : `${String(size)} MB`}
              </IonLabel>
            </IonSegmentButton>
          ))}
        </IonSegment>
        <IonButton disabled={busy} onClick={() => void generate()}>
          Generate test media
        </IonButton>
      </section>

      <section className="spike-section">
        <h2>2. Export</h2>
        <p>Part size</p>
        <IonSegment
          value={String(partMB)}
          onIonChange={(event) => {
            setPartMB(Number(event.detail.value));
          }}
        >
          {PART_SIZES_MB.map((size) => (
            <IonSegmentButton key={size} value={String(size)}>
              <IonLabel>{size} MB</IonLabel>
            </IonSegmentButton>
          ))}
        </IonSegment>
        <p>While writing, keep each part</p>
        <IonSegment
          value={strategy}
          onIonChange={(event) => {
            setStrategy(event.detail.value === 'memory' ? 'memory' : 'staged');
          }}
        >
          <IonSegmentButton value="staged">
            <IonLabel>In IndexedDB</IonLabel>
          </IonSegmentButton>
          <IonSegmentButton value="memory">
            <IonLabel>In memory</IonLabel>
          </IonSegmentButton>
        </IonSegment>
        <IonButton disabled={busy || !mediaKeys?.length} onClick={() => void exportZip()}>
          Export ZIP parts
        </IonButton>
        {status !== '' && <IonNote>{status}</IonNote>}
      </section>

      <section className="spike-section">
        <h2>3. Deliver</h2>
        <p>Share or save each part. Each tap opens the share sheet once.</p>
        {parts.map((part) => (
          <IonButton key={part.name} fill="outline" onClick={() => void share(part)}>
            {part.name} ({toMB(part.blob.size)} MB)
          </IonButton>
        ))}
        <div>
          <IonButton disabled={busy} fill="clear" color="danger" onClick={() => void deleteAll()}>
            Delete test media
          </IonButton>
        </div>
      </section>

      <ResultsPanel
        spike="large-export"
        rows={rows}
        onClear={() => {
          setRows([]);
          log.clear();
        }}
      />
    </>
  );
}
