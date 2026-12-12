/**
 * Clip tools shared by the video spikes (C4 video-audio, Phase 3 D4 video-quality): measuring a
 * clip (size, length, pixels, MB per minute, playback) and a button that opens a file picker or
 * the camera.
 *
 * @packageDocumentation
 */
import { IonButton } from '@ionic/react';
import { useRef, type ChangeEvent } from 'react';
import type { ResultRow } from './results-panel.tsx';
import { errorText, mediaInfo, toMB } from './spike-utils.ts';

/** The planned per-clip warning and limit, in MB. */
const CLIP_WARNING_MB = 50;
const CLIP_LIMIT_MB = 100;

/** How long a playback check waits before reporting a clip as not playable. */
const PLAYBACK_TIMEOUT_MS = 8000;

/** Whether this browser can play `blob`: waits for `canplay`, an error or the timeout. */
export async function playable(blob: Blob, kind: 'video' | 'audio'): Promise<string> {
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
export async function measureClip(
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

/** Props for {@link FileButton}. */
export interface FileButtonProps {
  label: string;
  accept: string;
  capture?: 'environment';
  onFile: (file: File) => void;
}

/** A button that opens a file picker or the camera and passes on the chosen file. */
export function FileButton({ label, accept, capture, onFile }: FileButtonProps) {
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
