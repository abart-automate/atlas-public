/**
 * The browser's media decoders, behind one interface so the media pipeline's logic can be tested
 * without a browser. Each decoder gives up (returns `undefined`) rather than throwing, so a file
 * the browser cannot decode (HEIC in Chrome, an odd codec) still saves, just without a thumbnail
 * or size.
 *
 * @packageDocumentation
 */

// ANDROID-RISK: R-03 (HEIC/HEIF from some Android cameras saves without a thumbnail in Chrome),
// R-07 (iPhone HEIC photos and HEVC clips may not decode in Chrome on Android).

/** A decoded picture: a photo, or a video frame, ready to draw. */
export interface DecodedImage {
  /** Pixel size as displayed: EXIF orientation is already applied by the browser. */
  readonly width: number;
  readonly height: number;
  readonly source: CanvasImageSource;
  /** Frees the decoded pixels. */
  close(): void;
}

/** What could be read from a video: its size and length, and a frame for the poster. */
export interface DecodedVideo {
  readonly width?: number;
  readonly height?: number;
  readonly durationSec?: number;
  /** A frame from the first second, when one could be drawn. */
  readonly frame?: DecodedImage;
}

/** The decoders the media pipeline uses. */
export interface MediaDecoders {
  image(file: Blob): Promise<DecodedImage | undefined>;
  video(file: Blob): Promise<DecodedVideo | undefined>;
  audio(file: Blob): Promise<{ readonly durationSec?: number } | undefined>;
  /** `picture` scaled to `width` × `height` as a JPEG at `quality` (0–1). */
  jpeg(
    picture: DecodedImage,
    width: number,
    height: number,
    quality: number,
  ): Promise<Blob | undefined>;
}

/** Longest a decoder waits for the browser before giving up. */
const DECODE_TIMEOUT_MS = 15_000;

/** The second a video's poster frame is taken from (or its middle, if shorter). */
const POSTER_SECOND = 1;

/**
 * Longest the poster frame may take once a video's size and length are known. Short, so a video
 * Safari will not give a frame for still saves promptly, with its size and length.
 */
const POSTER_TIMEOUT_MS = 5_000;

/** `HTMLMediaElement.HAVE_CURRENT_DATA`: a frame at the current time can be drawn. */
const HAVE_CURRENT_DATA = 2;

/** `promise`, or `undefined` once `ms` pass or if it fails. */
async function settle<T>(promise: Promise<T>, ms = DECODE_TIMEOUT_MS): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => {
      resolve(undefined);
    }, ms);
  });
  try {
    return await Promise.race([promise.catch(() => undefined), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** Resolves when `target` fires `event`, rejects on `error`. */
function once(target: HTMLMediaElement, event: string): Promise<void> {
  return new Promise((resolve, reject) => {
    target.addEventListener(
      event,
      () => {
        resolve();
      },
      { once: true },
    );
    target.addEventListener(
      'error',
      () => {
        reject(new Error(`Could not decode media (${event})`));
      },
      { once: true },
    );
  });
}

/** A finite, positive number, else `undefined` (media elements report NaN or Infinity). */
function known(value: number): number | undefined {
  return Number.isFinite(value) && value > 0 ? value : undefined;
}

/** A media element playing `file`, and how to let it go. */
function mediaElement<K extends 'video' | 'audio'>(
  tag: K,
  file: Blob,
): { element: HTMLElementTagNameMap[K]; release: () => void } {
  const element = document.createElement(tag);
  const url = URL.createObjectURL(file);
  element.muted = true;
  element.preload = 'auto';
  if (element instanceof HTMLVideoElement) element.playsInline = true;
  element.src = url;
  const release = () => {
    element.removeAttribute('src');
    element.load();
    URL.revokeObjectURL(url);
  };
  return { element, release };
}

/** The real decoders: `createImageBitmap`, `<video>`, `<audio>` and a canvas. */
export const BROWSER_DECODERS: MediaDecoders = {
  async image(file) {
    // `from-image` (the default) applies EXIF orientation, so the bitmap is upright.
    const bitmap = await settle(createImageBitmap(file, { imageOrientation: 'from-image' }));
    if (bitmap === undefined) return undefined;
    return {
      width: bitmap.width,
      height: bitmap.height,
      source: bitmap,
      close: () => {
        bitmap.close();
      },
    };
  },

  async video(file) {
    const { element, release } = mediaElement('video', file);
    // Metadata, not data: iOS Safari loads no frames for a video that is neither shown nor
    // playing, so waiting for `loadeddata` stalled every save and lost the size and length too.
    const loaded = await settle(once(element, 'loadedmetadata').then(() => true));
    if (loaded !== true) {
      release();
      return undefined;
    }
    const durationSec = known(element.duration);
    const width = known(element.videoWidth);
    const height = known(element.videoHeight);
    const at = Math.min(POSTER_SECOND, (durationSec ?? 0) / 2);
    const ready =
      width !== undefined && height !== undefined
        ? await settle(posterFrame(element, at), POSTER_TIMEOUT_MS)
        : undefined;
    const frame: DecodedImage | undefined =
      ready !== undefined && width !== undefined && height !== undefined
        ? { width, height, source: element, close: release }
        : undefined;
    if (frame === undefined) release();
    return {
      ...(width === undefined ? {} : { width }),
      ...(height === undefined ? {} : { height }),
      ...(durationSec === undefined ? {} : { durationSec }),
      ...(frame === undefined ? {} : { frame }),
    };
  },

  async audio(file) {
    const { element, release } = mediaElement('audio', file);
    try {
      const loaded = await settle(once(element, 'loadedmetadata').then(() => true));
      if (loaded !== true) return undefined;
      const durationSec = known(element.duration);
      return durationSec === undefined ? {} : { durationSec };
    } finally {
      release();
    }
  },

  async jpeg(picture, width, height, quality) {
    return settle(drawJpeg(picture, width, height, quality));
  },
};

/**
 * Brings the frame at `at` seconds into `element`, ready to draw. A seek is enough in most
 * browsers; iOS Safari may still have no data for a detached element, so then a muted inline
 * play (allowed without a tap) makes it load, and the seek is made again.
 */
async function posterFrame(element: HTMLVideoElement, at: number): Promise<true> {
  if (at > 0) await settle(seekTo(element, at), POSTER_TIMEOUT_MS / 2);
  if (element.readyState >= HAVE_CURRENT_DATA) return true;
  const loadedData = once(element, 'loadeddata');
  await element.play();
  element.pause();
  if (element.readyState < HAVE_CURRENT_DATA) await loadedData;
  if (at > 0) await seekTo(element, at);
  if (element.readyState < HAVE_CURRENT_DATA) throw new Error('No video frame');
  return true;
}

async function seekTo(element: HTMLVideoElement, at: number): Promise<true> {
  const done = once(element, 'seeked');
  element.currentTime = at;
  await done;
  return true;
}

/** Draws `picture` at `width` × `height` and encodes it as a JPEG. */
async function drawJpeg(
  picture: DecodedImage,
  width: number,
  height: number,
  quality: number,
): Promise<Blob | undefined> {
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d');
    if (context === null) return undefined;
    context.drawImage(picture.source, 0, 0, width, height);
    return canvas.convertToBlob({ type: 'image/jpeg', quality });
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (context === null) return undefined;
  context.drawImage(picture.source, 0, 0, width, height);
  return new Promise((resolve) => {
    canvas.toBlob(
      (blob) => {
        resolve(blob ?? undefined);
      },
      'image/jpeg',
      quality,
    );
  });
}
