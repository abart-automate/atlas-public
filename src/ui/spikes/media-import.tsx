/**
 * Spike C3, media import: picks many photos and videos at once from the photo library and from
 * Files (including a cloud drive) and records what arrives: names, types, sizes and pixel size,
 * to confirm the originals and their file names come through.
 *
 * @packageDocumentation
 */
import { IonButton, IonNote } from '@ionic/react';
import { useRef, useState, type ChangeEvent } from 'react';
import { ResultsPanel, type ResultRow } from './results-panel.tsx';
import { errorText, imageSize, mediaInfo, toMB } from './spike-utils.ts';

/** The two pickers: the photo library, and the Files browser (no type filter). */
const SOURCES = {
  photos: { label: 'Import from Photos', accept: 'image/*,video/*' },
  files: { label: 'Import from Files', accept: '' },
} as const;
type Source = keyof typeof SOURCES;

/** Reads pixel size (and duration for video) of one picked file. */
async function describeFile(file: File): Promise<ResultRow> {
  const started = performance.now();
  let size = { width: 0, height: 0, seconds: 0 };
  let note = '';
  try {
    if (file.type.startsWith('video/')) size = await mediaInfo(file, 'video');
    else if (file.type.startsWith('image/')) size = { ...(await imageSize(file)), seconds: 0 };
  } catch (error) {
    note = errorText(error);
  }
  return {
    name: file.name,
    type: file.type,
    mb: toMB(file.size),
    width: size.width,
    height: size.height,
    seconds: size.seconds,
    readMs: Math.round(performance.now() - started),
    modified: new Date(file.lastModified).toISOString(),
    note,
  };
}

/** Props for {@link Picker}. */
interface PickerProps {
  source: Source;
  /** Called with the picked files and the time from tap to pick. */
  onPick: (source: Source, files: File[], pickMs: number) => void;
}

/** A button that opens one file picker and reports what was picked. */
function Picker({ source, onPick }: PickerProps) {
  const input = useRef<HTMLInputElement>(null);
  const tappedAt = useRef(0);
  const { label, accept } = SOURCES[source];

  const onChange = (event: ChangeEvent<HTMLInputElement>) => {
    const pickMs = performance.now() - tappedAt.current;
    const files = [...(event.currentTarget.files ?? [])];
    event.currentTarget.value = '';
    if (files.length > 0) onPick(source, files, pickMs);
  };

  return (
    <>
      <input
        ref={input}
        type="file"
        multiple
        {...(accept !== '' && { accept })}
        hidden
        onChange={onChange}
      />
      <IonButton
        onClick={() => {
          tappedAt.current = performance.now();
          input.current?.click();
        }}
      >
        {label}
      </IonButton>
    </>
  );
}

/** The media-import spike page. */
export default function MediaImportSpike() {
  const [rows, setRows] = useState<ResultRow[]>([]);
  const [status, setStatus] = useState('');
  const batch = useRef(0);

  const onPick = async (source: Source, files: File[], pickMs: number) => {
    batch.current += 1;
    const id = batch.current;
    const totalBytes = files.reduce((sum, file) => sum + file.size, 0);
    const summary: ResultRow = {
      name: `batch ${String(id)} (${source})`,
      type: 'summary',
      mb: toMB(totalBytes),
      files: files.length,
      pickMs: Math.round(pickMs),
    };
    setRows((previous) => [...previous, summary]);
    // One file at a time, as an import would, so large batches do not exhaust memory.
    for (const [index, file] of files.entries()) {
      setStatus(`Reading ${String(index + 1)} of ${String(files.length)}�`);
      const row = { batch: id, ...(await describeFile(file)) };
      setRows((previous) => [...previous, row]);
    }
    setStatus(
      `Batch ${String(id)}: ${String(files.length)} files, ${String(toMB(totalBytes))} MB.`,
    );
  };

  return (
    <>
      <section className="spike-section">
        <p>
          Pick 50 photos and 2 videos in one go, first from Photos, then from Files (include a cloud
          drive such as iCloud Drive or Google Drive). Check that names and pixel sizes match the
          originals.
        </p>
        {(Object.keys(SOURCES) as Source[]).map((source) => (
          <Picker key={source} source={source} onPick={(...args) => void onPick(...args)} />
        ))}
        {status !== '' && <IonNote>{status}</IonNote>}
      </section>
      <ResultsPanel
        spike="media-import"
        rows={rows}
        onClear={() => {
          setRows([]);
          setStatus('');
        }}
      />
    </>
  );
}
