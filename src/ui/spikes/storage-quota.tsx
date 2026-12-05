/**
 * Spike C5, storage quota: after asking for persistent storage, writes incompressible test data
 * in 100 MB steps until the browser refuses or the cap is reached, comparing the browser's quota
 * estimate with what actually fits. The data stays, so a later visit can check it survived an
 * app close and a 7-day idle.
 *
 * @packageDocumentation
 */
import { IonButton, IonNote } from '@ionic/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { estimate, requestPersistentStorage, type StorageEstimate } from '../../pwa/index.ts';
import { ResultsPanel, type ResultRow } from './results-panel.tsx';
import { clearStore, getAllValues, getValue, putValue } from './spike-db.ts';
import { errorText, incompressibleBytes, MB, toMB } from './spike-utils.ts';

/** Most test data the spike writes: 3 GB, to spare test phones (decided 2026-12-05). */
const CAP_BYTES = 3 * 1024 * MB;

/** Data per step, written as several smaller records to keep memory use low. */
const CHUNK_BYTES = 10 * MB;
const CHUNKS_PER_STEP = 10;

/** What the spike records about each stored chunk; the chunk itself lives in `quota`. */
interface ChunkMeta {
  key: string;
  step: number;
  bytes: number;
  /** Value stamped at the start of the chunk, read back to verify it. */
  seed: number;
  writtenAt: string;
}

/** Summary of the test data already stored. */
interface Stored {
  chunks: ChunkMeta[];
  bytes: number;
  steps: number;
  firstWrittenAt?: string;
}

function isChunkMeta(value: unknown): value is ChunkMeta {
  return typeof value === 'object' && value !== null && 'key' in value && 'seed' in value;
}

async function readStored(): Promise<Stored> {
  const chunks = (await getAllValues('quota-meta')).filter(isChunkMeta);
  const firstWrittenAt = chunks.map((chunk) => chunk.writtenAt).sort()[0];
  return {
    chunks,
    bytes: chunks.reduce((sum, chunk) => sum + chunk.bytes, 0),
    steps: Math.max(0, ...chunks.map((chunk) => chunk.step)),
    ...(firstWrittenAt !== undefined && { firstWrittenAt }),
  };
}

/** Reads a chunk back and checks its size and stamp. */
async function verifyChunk(meta: ChunkMeta): Promise<boolean> {
  const blob = await getValue('quota', meta.key);
  if (!(blob instanceof Blob) || blob.size !== meta.bytes) return false;
  const head = await blob.slice(0, 8).arrayBuffer();
  return new DataView(head).getFloat64(0) === meta.seed;
}

function daysSince(iso: string): number {
  return Math.round(((Date.now() - Date.parse(iso)) / 86_400_000) * 10) / 10;
}

/** The storage-quota spike page. */
export default function StorageQuotaSpike() {
  const [rows, setRows] = useState<ResultRow[]>([]);
  const [stored, setStored] = useState<Stored>();
  const [quota, setQuota] = useState<StorageEstimate>();
  const [persistence, setPersistence] = useState('');
  const [running, setRunning] = useState(false);
  const stopRequested = useRef(false);
  /** Read through a function: the flag changes while the loop below awaits. */
  const isStopRequested = () => stopRequested.current;

  const add = (row: ResultRow) => {
    setRows((previous) => [...previous, row]);
  };

  const refresh = useCallback(async () => {
    const [nextStored, nextQuota] = await Promise.all([readStored(), estimate()]);
    setStored(nextStored);
    setQuota(nextQuota);
    return { stored: nextStored, quota: nextQuota };
  }, []);

  useEffect(() => {
    let live = true;
    void Promise.all([readStored(), estimate()]).then(([nextStored, nextQuota]) => {
      if (!live) return;
      setStored(nextStored);
      setQuota(nextQuota);
    });
    return () => {
      live = false;
    };
  }, []);

  const askPersistence = async () => {
    const status = await requestPersistentStorage();
    setPersistence(status);
    add({ action: 'persist()', result: status });
    await refresh();
  };

  /** Writes one 100 MB step. Returns false if the browser refused. */
  const writeStep = async (step: number): Promise<boolean> => {
    const started = performance.now();
    for (let index = 0; index < CHUNKS_PER_STEP; index += 1) {
      const seed = step * 1000 + index;
      const meta: ChunkMeta = {
        key: `step-${String(step).padStart(4, '0')}-${String(index).padStart(2, '0')}`,
        step,
        bytes: CHUNK_BYTES,
        seed,
        writtenAt: new Date().toISOString(),
      };
      try {
        await putValue('quota', meta.key, new Blob([incompressibleBytes(CHUNK_BYTES, seed)]));
        await putValue('quota-meta', meta.key, meta);
      } catch (error) {
        const now = await refresh();
        add({
          action: `write step ${String(step)}`,
          result: errorText(error),
          storedMB: toMB(now.stored.bytes),
          usageMB: now.quota ? toMB(now.quota.usage) : null,
          quotaMB: now.quota ? toMB(now.quota.quota) : null,
        });
        return false;
      }
    }
    const now = await refresh();
    add({
      action: `write step ${String(step)}`,
      result: 'ok',
      stepMs: Math.round(performance.now() - started),
      storedMB: toMB(now.stored.bytes),
      usageMB: now.quota ? toMB(now.quota.usage) : null,
      quotaMB: now.quota ? toMB(now.quota.quota) : null,
      persisted: now.quota?.persisted ?? null,
    });
    return true;
  };

  const run = async (untilCap: boolean) => {
    setRunning(true);
    stopRequested.current = false;
    try {
      let current = await readStored();
      do {
        if (current.bytes + CHUNK_BYTES * CHUNKS_PER_STEP > CAP_BYTES) {
          add({ action: 'run', result: `stopped at the ${String(toMB(CAP_BYTES))} MB cap` });
          break;
        }
        if (!(await writeStep(current.steps + 1))) break;
        current = await readStored();
      } while (untilCap && !isStopRequested());
    } finally {
      setRunning(false);
    }
  };

  const verify = async () => {
    setRunning(true);
    try {
      const { chunks } = await readStored();
      let ok = 0;
      for (const chunk of chunks) if (await verifyChunk(chunk)) ok += 1;
      add({
        action: 'verify',
        result: `${String(ok)} of ${String(chunks.length)} chunks intact`,
        daysSinceFirstWrite: stored?.firstWrittenAt ? daysSince(stored.firstWrittenAt) : null,
      });
    } catch (error) {
      add({ action: 'verify', result: errorText(error) });
    } finally {
      setRunning(false);
    }
  };

  const deleteData = async () => {
    await clearStore('quota');
    await clearStore('quota-meta');
    add({ action: 'delete', result: 'test data deleted' });
    await refresh();
  };

  return (
    <>
      <section className="spike-section">
        <h2>Now</h2>
        <p>
          Stored:{' '}
          {stored ? `${String(toMB(stored.bytes))} MB in ${String(stored.steps)} steps` : '…'}
          {stored?.firstWrittenAt &&
            `, first written ${stored.firstWrittenAt.slice(0, 10)} (${String(daysSince(stored.firstWrittenAt))} days ago)`}
          <br />
          Browser estimate:{' '}
          {quota
            ? `${String(toMB(quota.usage))} MB used of ${String(toMB(quota.quota))} MB; persisted: ${String(quota.persisted)}`
            : 'unavailable'}
        </p>
      </section>

      <section className="spike-section">
        <h2>Test</h2>
        <p>
          1. Ask for persistence. 2. Run to the {toMB(CAP_BYTES)} MB cap (stops early if the browser
          refuses). 3. Close the app fully, reopen this page and verify. 4. Verify again after 7
          days without opening the app.
        </p>
        <IonButton disabled={running} onClick={() => void askPersistence()}>
          Ask for persistence
        </IonButton>
        {persistence !== '' && <IonNote>{persistence}</IonNote>}
        <div>
          <IonButton disabled={running} onClick={() => void run(false)}>
            Write 100 MB
          </IonButton>
          <IonButton disabled={running} onClick={() => void run(true)}>
            Run to cap
          </IonButton>
          <IonButton
            disabled={!running}
            fill="outline"
            onClick={() => {
              stopRequested.current = true;
            }}
          >
            Stop
          </IonButton>
        </div>
        <IonButton disabled={running} fill="outline" onClick={() => void verify()}>
          Verify stored data
        </IonButton>
        <IonButton disabled={running} fill="clear" color="danger" onClick={() => void deleteData()}>
          Delete test data
        </IonButton>
      </section>

      <ResultsPanel
        spike="storage-quota"
        rows={rows}
        extra={{ capMB: toMB(CAP_BYTES), stored: { ...stored, chunks: stored?.chunks.length } }}
        onClear={() => {
          setRows([]);
        }}
      />
    </>
  );
}
