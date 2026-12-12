/**
 * The scale part of the media device check (Phase 3 E2): seed 1,000 devices with 10,000 photos,
 * then scroll a plain device list (pages of 50 loaded as the end comes near, each row with its
 * thumbnail) automatically from top to bottom while timing every frame.
 *
 * @packageDocumentation
 */
import { IonButton, IonNote } from '@ionic/react';
import { useEffect, useRef, useState } from 'react';
import type { SummaryRow } from '../../persistence/database.ts';
import { frameStats } from './frame-stats.ts';
import {
  clearScale,
  openScaleList,
  scaleSeeded,
  seedScale,
  SCALE_DEVICES,
  SCALE_PHOTOS_PER_DEVICE,
  type ScaleList,
} from './media-scale-check.ts';
import type { ResultRow } from './results-panel.tsx';
import { errorText } from './spike-utils.ts';

/** Pixels the automatic scroll moves per frame (about 1,800 px a second at 60 Hz). */
const SCROLL_PX_PER_FRAME = 30;

/** Load the next page when the end of the list is this close, in px. */
const LOAD_AHEAD_PX = 1500;

/** A row of the list. */
interface Row {
  readonly summary: SummaryRow;
  readonly thumbnail: string | undefined;
}

/** Props for {@link MediaScaleSection}. */
export interface MediaScaleSectionProps {
  /** Adds a result row. */
  onRow: (row: ResultRow) => void;
}

/** Median of `values`, to one decimal. */
function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return Math.round((sorted[Math.floor(sorted.length / 2)] ?? 0) * 10) / 10;
}

/** The seed-and-scroll section. */
export function MediaScaleSection({ onRow }: MediaScaleSectionProps) {
  const viewport = useRef<HTMLDivElement>(null);
  const list = useRef<ScaleList>(undefined);
  const pageMs = useRef<number[]>([]);
  const loading = useRef(false);
  const done = useRef(false);
  /** The rows so far, read by the scroll loop without waiting for a render. */
  const rowsRef = useRef<Row[]>([]);
  const [rows, setRows] = useState<Row[]>([]);
  const [seeded, setSeeded] = useState<number>();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');

  /** Loads the next page, unless one is loading or the list is complete. */
  const loadMore = async () => {
    const open = list.current;
    if (open === undefined || loading.current || done.current) return;
    loading.current = true;
    try {
      const last = rowsRef.current.at(-1)?.summary;
      const page = await open.page(last);
      pageMs.current.push(page.ms);
      if (page.rows.length === 0) done.current = true;
      const added = page.rows.map((summary) => ({
        summary,
        thumbnail: page.thumbnails.get(summary.id),
      }));
      rowsRef.current = [...rowsRef.current, ...added];
      setRows(rowsRef.current);
    } finally {
      loading.current = false;
    }
  };
  const run = async (label: string, action: () => Promise<void>) => {
    setBusy(true);
    setNote(`${label}…`);
    try {
      await action();
    } catch (error) {
      setNote(`${label} failed: ${errorText(error)}`);
    } finally {
      setBusy(false);
    }
  };

  const seed = () =>
    run('Seeding', async () => {
      closeList();
      const { ms, thumbnailMB } = await seedScale((devices) => {
        setNote(`Seeding: ${String(devices)} of ${String(SCALE_DEVICES)} devices…`);
      });
      setSeeded(SCALE_DEVICES);
      onRow({
        check: 'scale seed',
        devices: SCALE_DEVICES,
        photos: SCALE_DEVICES * SCALE_PHOTOS_PER_DEVICE,
        thumbnailMB,
        seedMs: ms,
      });
      await showTop();
      setNote(
        `Seeded in ${String(Math.round(ms / 100) / 10)} s (row added to Results). ` +
          'Now tap Scroll the list.',
      );
    });

  /** Opens the list at its first page, so it shows as soon as there is data. */
  const showTop = async () => {
    closeList();
    list.current = openScaleList();
    await loadMore();
  };

  useEffect(() => {
    scaleSeeded()
      .then((devices) => {
        setSeeded(devices);
        // Already seeded on an earlier visit: show the list's first page straight away.
        if (devices === SCALE_DEVICES) void showTop();
      })
      .catch(() => {
        setSeeded(0);
      });
    return () => {
      list.current?.close();
    };
    // Once, on opening: the functions it calls read only refs and state setters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const closeList = () => {
    list.current?.close();
    list.current = undefined;
    rowsRef.current = [];
    pageMs.current = [];
    done.current = false;
    setRows([]);
  };

  /** Opens the list at the top, then scrolls it to the end while timing frames. */
  const scroll = () =>
    run('Scrolling', async () => {
      await showTop();
      const element = viewport.current;
      if (element === null) throw new Error('No list');
      element.scrollTop = 0;
      const deltas = await new Promise<number[]>((resolve) => {
        const gaps: number[] = [];
        let previous: number | undefined;
        const frame = (now: number) => {
          if (previous !== undefined) gaps.push(now - previous);
          previous = now;
          element.scrollTop += SCROLL_PX_PER_FRAME;
          const remaining = element.scrollHeight - element.scrollTop - element.clientHeight;
          if (remaining < LOAD_AHEAD_PX) void loadMore();
          if (done.current && remaining <= 1) resolve(gaps);
          else requestAnimationFrame(frame);
        };
        requestAnimationFrame(frame);
      });
      const shown = rowsRef.current;
      onRow({
        check: 'scale scroll',
        rowsShown: shown.length,
        thumbnailsShown: shown.filter((row) => row.thumbnail !== undefined).length,
        pages: pageMs.current.length,
        pageMedianMs: median(pageMs.current),
        pageSlowestMs: Math.round(Math.max(...pageMs.current) * 10) / 10,
        ...frameStats(deltas),
      });
      setNote(`Scrolled ${String(shown.length)} devices (row added to Results).`);
    });

  const clear = () =>
    run('Clearing scale data', async () => {
      closeList();
      await clearScale();
      setSeeded(0);
      setNote('Scale data cleared.');
    });

  return (
    <section className="spike-section">
      <p>
        Scale: seed {SCALE_DEVICES.toLocaleString()} devices with{' '}
        {(SCALE_DEVICES * SCALE_PHOTOS_PER_DEVICE).toLocaleString()} photos (once; it stays), then
        scroll the device list from top to bottom. <code>longFrames</code> should be 0 or close to
        it.
      </p>
      <IonButton disabled={busy} onClick={() => void seed()}>
        {seeded === SCALE_DEVICES ? 'Seed again' : 'Seed 1,000 devices'}
      </IonButton>
      <IonButton disabled={busy || seeded !== SCALE_DEVICES} onClick={() => void scroll()}>
        Scroll the list
      </IonButton>
      <IonButton disabled={busy} fill="outline" onClick={() => void clear()}>
        Clear scale data
      </IonButton>
      <IonNote>{note}</IonNote>
      <div
        ref={viewport}
        className="scale-list"
        aria-label="Device list"
        onScroll={(event) => {
          const element = event.currentTarget;
          const remaining = element.scrollHeight - element.scrollTop - element.clientHeight;
          if (remaining < LOAD_AHEAD_PX) void loadMore();
        }}
      >
        {rows.map(({ summary, thumbnail }) => (
          <div key={summary.id} className="scale-row">
            {thumbnail === undefined ? (
              <span className="scale-thumb" />
            ) : (
              <img className="scale-thumb" src={thumbnail} alt="" width={64} height={48} />
            )}
            <span>{summary.name}</span>
          </div>
        ))}
      </div>
    </section>
  );
}
