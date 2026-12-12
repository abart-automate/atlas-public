/**
 * The browser's recorders for media made in the app, through `MediaRecorder`: voice notes from
 * the microphone (DECISIONS › Audio format) and video from the camera with sound (DECISIONS ›
 * Video route). Each records in the first type of its preference list the browser supports, and
 * releases the microphone and camera when it stops.
 *
 * @packageDocumentation
 */

// ANDROID-RISK: R-06 (Chrome on Android may record audio only as WebM/Opus), R-13 (and video only
// as WebM; whether the iPhone plays either is unchecked).

/** Audio types in order of preference: AAC in MP4 plays on every target (spike C4). */
export const AUDIO_TYPE_PREFERENCE = [
  'audio/mp4;codecs=mp4a.40.2',
  'audio/mp4',
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/ogg;codecs=opus',
] as const;

/** Video types in order of preference: H.264 in MP4 plays on every target (D4 measuring page). */
export const VIDEO_TYPE_PREFERENCE = [
  'video/mp4;codecs=avc1.640028,mp4a.40.2',
  'video/mp4;codecs=avc1,mp4a.40.2',
  'video/mp4',
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm',
] as const;

/** Video size and bit rate (DECISIONS › Video route): 1080p at 5 Mbit/s, about 35 MB a minute. */
export const VIDEO_SETTINGS = {
  width: 1920,
  height: 1080,
  frameRate: 30,
  videoBitsPerSecond: 5_000_000,
  audioBitsPerSecond: 128_000,
} as const;

/**
 * The first type in `preference` that `isSupported` accepts, or `undefined` to let the browser
 * pick its own.
 */
export function chooseRecordingType(
  preference: readonly string[],
  isSupported: (type: string) => boolean,
): string | undefined {
  return preference.find((type) => isSupported(type));
}

/** A recording in progress. */
export interface Recorder {
  /** Ends the recording and gives what was recorded, typed by the recorder. */
  stop(): Promise<Blob>;
  /** Ends the recording and throws it away. */
  cancel(): void;
}

/** Opens the microphone (and camera) and starts recording. */
export type StartRecorder = () => Promise<Recorder>;

/** How often the recorder hands over data while recording, in ms. */
const CHUNK_MS = 1000;

/** Stops every track of `stream`, releasing the microphone and camera. */
function release(stream: MediaStream): void {
  stream.getTracks().forEach((track) => {
    track.stop();
  });
}

/**
 * Records `stream` in the first supported type of `preference`; stopping or cancelling releases
 * the stream and calls `onRelease`.
 */
function record(
  stream: MediaStream,
  preference: readonly string[],
  options: MediaRecorderOptions,
  onRelease: () => void = () => {},
): Recorder {
  const done = () => {
    release(stream);
    onRelease();
  };
  try {
    const mimeType = chooseRecordingType(preference, (type) => MediaRecorder.isTypeSupported(type));
    const recorder = new MediaRecorder(stream, {
      ...options,
      ...(mimeType === undefined ? {} : { mimeType }),
    });
    const chunks: Blob[] = [];
    recorder.addEventListener('dataavailable', (event) => {
      if (event.data.size > 0) chunks.push(event.data);
    });
    recorder.start(CHUNK_MS);
    return {
      stop: () =>
        new Promise<Blob>((resolve) => {
          recorder.addEventListener(
            'stop',
            () => {
              done();
              resolve(new Blob(chunks, { type: recorder.mimeType }));
            },
            { once: true },
          );
          recorder.stop();
        }),
      cancel: () => {
        if (recorder.state !== 'inactive') recorder.stop();
        done();
      },
    };
  } catch (error) {
    done();
    throw error;
  }
}

/** The browser's voice recorder: the microphone, in the preferred audio type. */
export const startBrowserRecorder: StartRecorder = async () => {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
  return record(stream, AUDIO_TYPE_PREFERENCE, {});
};

/**
 * A video recorder on the rear camera with sound, at {@link VIDEO_SETTINGS}, shown live in
 * `preview` (which should be `playsInline` and `muted`). `onStream` receives the stream once it
 * runs, for camera controls.
 */
export function videoRecorder(
  preview: HTMLVideoElement,
  onStream: (stream: MediaStream) => void = () => {},
): StartRecorder {
  return async () => {
    const { width, height, frameRate, videoBitsPerSecond, audioBitsPerSecond } = VIDEO_SETTINGS;
    const stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { ideal: 'environment' },
        width: { ideal: width },
        height: { ideal: height },
        frameRate: { ideal: frameRate },
      },
      audio: true,
    });
    preview.srcObject = stream;
    await preview.play().catch(() => undefined);
    onStream(stream);
    return record(stream, VIDEO_TYPE_PREFERENCE, { videoBitsPerSecond, audioBitsPerSecond }, () => {
      preview.srcObject = null;
    });
  };
}
