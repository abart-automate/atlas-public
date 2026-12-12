/**
 * Names and types for media made in the app (Rapid shots, voice notes), which have no file name of
 * their own, unlike imported files and the phone camera's shots.
 *
 * @packageDocumentation
 */

/** File extensions by base MIME type, so an exported file opens on any phone or computer. */
const EXTENSIONS: Readonly<Record<string, string>> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/heic': 'heic',
  'video/quicktime': 'mov',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'audio/mp4': 'm4a',
  'audio/aac': 'aac',
  'audio/webm': 'webm',
  'audio/ogg': 'ogg',
};

/**
 * A MIME type without its parameters, lower case: `audio/mp4; codecs=mp4a.40.2` → `audio/mp4`.
 * The codec is recorded inside the file itself.
 */
export function baseMimeType(type: string): string {
  return (type.split(';', 1)[0] ?? '').trim().toLowerCase();
}

/** The usual extension for `type` (parameters ignored), or `undefined` when it is not known. */
export function extensionFor(type: string): string | undefined {
  return EXTENSIONS[baseMimeType(type)];
}

/**
 * A name for media made at `at`, from local time to the millisecond (so a burst never repeats a
 * name), with the extension of `type`: `IMG_20261212_135318_123.jpg`, `AUDIO_….m4a`.
 */
export function captureFileName(prefix: string, at: Date, type: string, fallback: string): string {
  const pad = (n: number, width = 2) => String(n).padStart(width, '0');
  const date = `${String(at.getFullYear())}${pad(at.getMonth() + 1)}${pad(at.getDate())}`;
  const time = `${pad(at.getHours())}${pad(at.getMinutes())}${pad(at.getSeconds())}`;
  const extension = extensionFor(type) ?? fallback;
  return `${prefix}_${date}_${time}_${pad(at.getMilliseconds(), 3)}.${extension}`;
}
