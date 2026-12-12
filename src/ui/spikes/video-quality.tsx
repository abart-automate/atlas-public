/**
 * Phase 3 D4, video quality: Safari re-encodes video taken through the file input to 360 × 480
 * (spike C4), which is not good enough (DECISIONS › Video quality). This page measures the two
 * other routes on the phone, so the product owner can choose one:
 *
 * - **in-app recording**: the camera through `getUserMedia` and `MediaRecorder`, at a chosen size
 *   and bit rate;
 * - **import**: a clip already shot in the Camera app, picked from Photos or from Files (does the
 *   picker hand over the original or re-encode it?).
 *
 * Each clip is measured (type, pixels, length, MB per minute, minutes to the 50 / 100 MB
 * warnings, playback) and can be shared to check playback elsewhere.
 *
 * @packageDocumentation
 */
import { IonButton, IonNote, IonSelect, IonSelectOption } from '@ionic/react';
import { useEffect, useRef, useState } from 'react';
import { FileButton, measureClip } from './clip-tools.tsx';
import { ResultsPanel, type ResultRow } from './results-panel.tsx';
import { errorText, shareOrDownload } from './spike-utils.ts';
import { extensionFor } from '../media/capture-names.ts';

/** Video recording types in order of preference: H.264 in MP4 plays everywhere. */
const VIDEO_CANDIDATES = [
  'video/mp4;codecs=avc1.640028,mp4a.40.2',
  'video/mp4;codecs=avc1',
  'video/mp4',
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm',
];

/** Recording sizes to try (landscape numbers; the phone may give them portrait). */
const SIZES = {
  '720p': { width: 1280, height: 720 },
  '1080p': { width: 1920, height: 1080 },
  '4K': { width: 3840, height: 2160 },
} as const;
type SizeName = keyof typeof SIZES;

/** Bit rates to try, in Mbit/s; "default" leaves it to the browser. */
const BITRATES = ['default', '2.5', '5', '8', '12'] as const;
type Bitrate = (typeof BITRATES)[number];

/** A recording in progress. */
interface Recording {
  recorder: MediaRecorder;
  stream: MediaStream;
  startedAt: number;
  label: string;
}

/** The video-quality page. */
export default function VideoQualitySpike() {
  const preview = useRef<HTMLVideoElement>(null);
  const [rows, setRows] = useState<ResultRow[]>([]);
  const [size, setSize] = useState<SizeName>('1080p');
  const [bitrate, setBitrate] = useState<Bitrate>('5');
  const [recording, setRecording] = useState<Recording>();
  const [last, setLast] = useState<Blob>();
  const [status, setStatus] = useState('');

  const add = (row: ResultRow) => {
    setRows((previous) => [...previous, row]);
  };

  // Leaving the page releases the camera.
  useEffect(
    () => () => {
      recording?.stream.getTracks().forEach((track) => {
        track.stop();
      });
    },
    [recording],
  );

  const measure = async (source: string, blob: Blob, seconds?: number, extra: ResultRow = {}) => {
    setStatus('Measuring…');
    add({ ...(await measureClip(source, blob, 'video', seconds)), ...extra });
    setLast(blob);
    setStatus('');
  };

  const start = async () => {
    const wanted = SIZES[size];
    const stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { ideal: 'environment' },
        width: { ideal: wanted.width },
        height: { ideal: wanted.height },
      },
      audio: true,
    });
    try {
      if (preview.current !== null) {
        preview.current.srcObject = stream;
        await preview.current.play().catch(() => undefined);
      }
      const mimeType = VIDEO_CANDIDATES.find((type) => MediaRecorder.isTypeSupported(type));
      const options: MediaRecorderOptions = {
        ...(mimeType === undefined ? {} : { mimeType }),
        ...(bitrate === 'default' ? {} : { videoBitsPerSecond: Number(bitrate) * 1_000_000 }),
      };
      const recorder = new MediaRecorder(stream, options);
      const chunks: Blob[] = [];
      recorder.addEventListener('dataavailable', (event) => {
        if (event.data.size > 0) chunks.push(event.data);
      });
      const startedAt = performance.now();
      const settings = stream.getVideoTracks()[0]?.getSettings();
      const label = `in-app ${size} @ ${bitrate === 'default' ? 'default' : `${bitrate} Mbit/s`}`;
      recorder.addEventListener(
        'stop',
        () => {
          stream.getTracks().forEach((track) => {
            track.stop();
          });
          if (preview.current !== null) preview.current.srcObject = null;
          const seconds = Math.round((performance.now() - startedAt) / 100) / 10;
          void measure(label, new Blob(chunks, { type: recorder.mimeType }), seconds, {
            recorderType: recorder.mimeType,
            trackSize: `${String(settings?.width ?? '?')}×${String(settings?.height ?? '?')}`,
            trackFps: settings?.frameRate ?? null,
          });
        },
        { once: true },
      );
      recorder.start(1000);
      setRecording({ recorder, stream, startedAt, label });
      setStatus(`Recording ${label}…`);
    } catch (error) {
      stream.getTracks().forEach((track) => {
        track.stop();
      });
      throw error;
    }
  };

  const stop = () => {
    recording?.recorder.stop();
    setRecording(undefined);
  };

  const share = async () => {
    if (last === undefined) return;
    const type = last.type || 'application/octet-stream';
    const file = new File([last], `atlas-video.${extensionFor(type) ?? 'bin'}`, { type });
    try {
      setStatus(`Clip ${await shareOrDownload(file)}.`);
    } catch (error) {
      setStatus(errorText(error));
    }
  };

  return (
    <>
      <section className="spike-section">
        <h2>1. Record in the app</h2>
        <p>
          Pick a size and bit rate, record about 30 seconds of a panel, then stop. Try 1080p at 5
          and at the default; then 4K if 1080p looks good. Look at the clip for sharpness too.
        </p>
        <IonSelect
          label="Size"
          value={size}
          disabled={recording !== undefined}
          onIonChange={(event) => {
            setSize(event.detail.value as SizeName);
          }}
        >
          {(Object.keys(SIZES) as SizeName[]).map((name) => (
            <IonSelectOption key={name} value={name}>
              {name}
            </IonSelectOption>
          ))}
        </IonSelect>
        <IonSelect
          label="Bit rate (Mbit/s)"
          value={bitrate}
          disabled={recording !== undefined}
          onIonChange={(event) => {
            setBitrate(event.detail.value as Bitrate);
          }}
        >
          {BITRATES.map((rate) => (
            <IonSelectOption key={rate} value={rate}>
              {rate}
            </IonSelectOption>
          ))}
        </IonSelect>
        <video ref={preview} autoPlay playsInline muted hidden={recording === undefined} />
        {recording === undefined ? (
          <IonButton
            onClick={() => {
              start().catch((error: unknown) => {
                add({ source: 'in-app', note: errorText(error) });
              });
            }}
          >
            Record video
          </IonButton>
        ) : (
          <IonButton onClick={stop}>Stop</IonButton>
        )}
      </section>
      <section className="spike-section">
        <h2>2. Import a clip shot in the Camera app</h2>
        <p>
          Shoot about 30 seconds in the Camera app first. Then pick it from Photos, and again from
          Files (save it to Files first): does either hand over the full-size original?
        </p>
        <FileButton
          label="Pick from Photos"
          accept="video/*"
          onFile={(file) => void measure(`import (Photos): ${file.name}`, file)}
        />
        <FileButton
          label="Pick from Files"
          accept=""
          onFile={(file) => void measure(`import (Files): ${file.name}`, file)}
        />
      </section>
      <section className="spike-section">
        <IonButton fill="outline" disabled={last === undefined} onClick={() => void share()}>
          Share last clip
        </IonButton>
        <IonNote>{status}</IonNote>
      </section>
      <ResultsPanel
        spike="video-quality"
        rows={rows}
        onClear={() => {
          setRows([]);
        }}
      />
    </>
  );
}
