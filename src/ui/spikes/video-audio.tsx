/**
 * Spike C4, video and audio: records video with the phone's camera app (file input) and audio
 * in the app (MediaRecorder). Records MIME type, size per minute at the default quality and
 * whether a clip plays, here and on the other platform, to confirm or revise the clip limits
 * (warning at 50 MB, limit 100 MB).
 *
 * @packageDocumentation
 */
import { IonButton, IonNote } from '@ionic/react';
import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { ResultsPanel, type ResultRow } from './results-panel.tsx';
import { errorText, mediaInfo, shareOrDownload, toMB } from './spike-utils.ts';

/** The planned per-clip warning and limit, in MB. */
const CLIP_WARNING_MB = 50;
const CLIP_LIMIT_MB = 100;

/** How long a playback check waits before reporting a clip as not playable. */
const PLAYBACK_TIMEOUT_MS = 8000;

/** Audio formats to ask MediaRecorder about, to see which each browser supports. */
const AUDIO_CANDIDATES = [
  'audio/mp4',
  'audio/mp4;codecs=mp4a.40.2',
  'audio/aac',
  'audio/webm',
  'audio/webm;codecs=opus',
  'audio/ogg;codecs=opus',
];

/** File extension for a recorded clip, so the other phone recognises it. */
function extensionFor(type: string): string {
  const base = type.split(';')[0] ?? '';
  const known: Record<string, string> = {
    'video/quicktime': 'mov',
    'video/mp4': 'mp4',
    'video/webm': 'webm',
    'audio/mp4': 'm4a',
    'audio/aac': 'aac',
    'audio/webm': 'webm',
    'audio/ogg': 'ogg',
  };
  return known[base] ?? 'bin';
}

/** Whether this browser can play `blob`: waits for `canplay`, an error or the timeout. */
async function playable(blob: Blob, kind: 'video' | 'audio'): Promise<string> {
  const url = URL.createObjectURL(blob);
  const element = document.createElement(kind);
  element.muted = true;
  element.preload = 'auto';
  try {
    return await new Promise<string>((resolve) => {
      const timer = setTimeout(() => {
        resolve('timeout');
      }, PLAYBACK_TIMEOUT_MS);
      element.oncanplay = () => {
        clearTimeout(timer);
        resolve('yes');
      };
      element.onerror = () => {
        clearTimeout(timer);
        resolve(`error ${String(element.error?.code ?? '?')}`);
      };
      element.src = url;
      element.load();
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Measures one clip: size, duration, size per minute and playback. */
async function measureClip(
  source: string,
  blob: Blob,
  kind: 'video' | 'audio',
  recordedSeconds?: number,
): Promise<ResultRow> {
  const info = await mediaInfo(blob, kind).catch((error: unknown) => errorText(error));
  const seconds = typeof info === 'string' || info.seconds < 0 ? recordedSeconds : info.seconds;
  const mbPerMinute =
    seconds !== undefined && seconds > 0 ? toMB((blob.size / seconds) * 60) : null;
  return {
    source,
    type: blob.type,
    mb: toMB(blob.size),
    seconds: seconds ?? null,
    width: typeof info === 'string' ? 0 : info.width,
    height: typeof info === 'string' ? 0 : info.height,
    mbPerMinute,
    minutesTo50MB: mbPerMinute ? Math.round((CLIP_WARNING_MB / mbPerMinute) * 10) / 10 : null,
    minutesTo100MB: mbPerMinute ? Math.round((CLIP_LIMIT_MB / mbPerMinute) * 10) / 10 : null,
    playsHere: await playable(blob, kind),
    canPlayType: document.createElement(kind).canPlayType(blob.type) || 'no',
    note: typeof info === 'string' ? info : '',
  };
}

/** A clip the tester may share to the other phone. */
interface Clip {
  blob: Blob;
  kind: 'video' | 'audio';
  url: string;
}

/** Props for {@link FileButton}. */
interface FileButtonProps {
  label: string;
  accept: string;
  capture?: 'environment';
  onFile: (file: File) => void;
}

/** A button that opens a file picker or the camera and passes on the chosen file. */
function FileButton({ label, accept, capture, onFile }: FileButtonProps) {
  const input = useRef<HTMLInputElement>(null);
  const onChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (file !== undefined) onFile(file);
  };
  return (
    <>
      <input
        ref={input}
        type="file"
        accept={accept}
        {...(capture && { capture })}
        hidden
        onChange={onChange}
      />
      <IonButton onClick={() => input.current?.click()}>{label}</IonButton>
    </>
  );
}

/** The video-audio spike page. */
export default function VideoAudioSpike() {
  const [rows, setRows] = useState<ResultRow[]>([]);
  const [clip, setClip] = useState<Clip>();
  const [recording, setRecording] = useState<{ recorder: MediaRecorder; startedAt: number }>();
  const [status, setStatus] = useState('');

  const add = (row: ResultRow) => {
    setRows((previous) => [...previous, row]);
  };

  // Release the previous clip's object URL when it is replaced or the page closes.
  useEffect(
    () => () => {
      if (clip) URL.revokeObjectURL(clip.url);
    },
    [clip],
  );

  const keep = (blob: Blob, kind: Clip['kind']) => {
    setClip({ blob, kind, url: URL.createObjectURL(blob) });
  };

  const onVideo = async (file: File) => {
    setStatus('Measuring video…');
    add(await measureClip('camera video', file, 'video'));
    keep(file, 'video');
    setStatus('');
  };

  const startAudio = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      // Default options: the browser's own format and quality, as the app would use.
      const recorder = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      recorder.ondataavailable = (event) => {
        chunks.push(event.data);
      };
      const startedAt = performance.now();
      recorder.onstop = () => {
        stream.getTracks().forEach((track) => {
          track.stop();
        });
        const seconds = Math.round((performance.now() - startedAt) / 100) / 10;
        const blob = new Blob(chunks, { type: recorder.mimeType });
        void measureClip('in-app audio', blob, 'audio', seconds).then((row) => {
          add(row);
          keep(blob, 'audio');
        });
      };
      recorder.start(1000);
      setRecording({ recorder, startedAt });
    } catch (error) {
      add({ source: 'in-app audio', note: errorText(error) });
    }
  };

  const stopAudio = () => {
    recording?.recorder.stop();
    setRecording(undefined);
  };

  const share = async () => {
    if (!clip) return;
    const type = clip.blob.type || 'application/octet-stream';
    const file = new File([clip.blob], `atlas-spike-${clip.kind}.${extensionFor(type)}`, { type });
    try {
      setStatus(`Clip ${await shareOrDownload(file)}.`);
    } catch (error) {
      setStatus(errorText(error));
    }
  };

  const onOtherClip = async (file: File) => {
    const kind = file.type.startsWith('audio/') ? 'audio' : 'video';
    add(await measureClip(`from other phone: ${file.name}`, file, kind));
    keep(file, kind);
  };

  const supported =
    typeof MediaRecorder === 'undefined'
      ? 'MediaRecorder unsupported'
      : AUDIO_CANDIDATES.filter((type) => MediaRecorder.isTypeSupported(type)).join(', ') ||
        'none of the listed types';

  return (
    <>
      <section className="spike-section">
        <h2>1. Video (phone camera)</h2>
        <p>Record clips of about 10 s and 60 s at the default quality.</p>
        <FileButton
          label="Record video"
          accept="video/*"
          capture="environment"
          onFile={(file) => void onVideo(file)}
        />
      </section>

      <section className="spike-section">
        <h2>2. Audio (in app)</h2>
        <p>Record about 10 s and 60 s of speech.</p>
        <IonNote>MediaRecorder supports: {supported}</IonNote>
        <div>
          {recording ? (
            <IonButton color="danger" onClick={stopAudio}>
              Stop recording
            </IonButton>
          ) : (
            <IonButton onClick={() => void startAudio()}>Record audio</IonButton>
          )}
        </div>
      </section>

      <section className="spike-section">
        <h2>3. Playback</h2>
        {clip &&
          (clip.kind === 'video' ? (
            <video src={clip.url} controls playsInline />
          ) : (
            <audio src={clip.url} controls />
          ))}
        <p>
          Share the last clip to the other phone (or a computer), then on that phone open this page
          and load it below.
        </p>
        <IonButton disabled={!clip} fill="outline" onClick={() => void share()}>
          Share last clip
        </IonButton>
        <FileButton
          label="Load a clip from another phone"
          accept="video/*,audio/*"
          onFile={(file) => void onOtherClip(file)}
        />
        {status !== '' && <IonNote>{status}</IonNote>}
      </section>

      <ResultsPanel
        spike="video-audio"
        rows={rows}
        extra={{ mediaRecorderTypes: supported }}
        onClear={() => {
          setRows([]);
        }}
      />
    </>
  );
}
