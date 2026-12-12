/** Small helpers shared by the device spikes. */

/** Bytes in a mebibyte, the unit spike results use. */
export const MB = 1024 * 1024;

/** Describes an error for a result row. */
export function errorText(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}

/** Bytes as mebibytes, to one decimal place. */
export function toMB(bytes: number): number {
  return Math.round((bytes / MB) * 10) / 10;
}

/** Decoded pixel size of an image file, honouring its EXIF orientation. */
export async function imageSize(blob: Blob): Promise<{ width: number; height: number }> {
  try {
    const bitmap = await createImageBitmap(blob);
    const size = { width: bitmap.width, height: bitmap.height };
    bitmap.close();
    return size;
  } catch {
    // Some browsers cannot decode every format (e.g. HEIC) with createImageBitmap.
    const url = URL.createObjectURL(blob);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      return { width: img.naturalWidth, height: img.naturalHeight };
    } finally {
      URL.revokeObjectURL(url);
    }
  }
}

/** Duration in seconds and, for video, pixel size of a media file, read by the browser. */
export async function mediaInfo(
  blob: Blob,
  kind: 'video' | 'audio',
): Promise<{ seconds: number; width: number; height: number }> {
  const url = URL.createObjectURL(blob);
  const element = document.createElement(kind);
  element.preload = 'metadata';
  try {
    await new Promise<void>((resolve, reject) => {
      element.onloadedmetadata = () => {
        resolve();
      };
      element.onerror = () => {
        reject(new Error(`Cannot read ${kind} metadata (${blob.type || 'unknown type'})`));
      };
      element.src = url;
    });
    const isVideo = element instanceof HTMLVideoElement;
    return {
      // Chrome reports Infinity for MediaRecorder WebM files, which have no duration header.
      seconds: Number.isFinite(element.duration) ? Math.round(element.duration * 10) / 10 : -1,
      width: isVideo ? element.videoWidth : 0,
      height: isVideo ? element.videoHeight : 0,
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * `size` bytes that do not compress or deduplicate: a random block with `seed` and an offset
 * stamped every 64 KiB, so no two blocks from different seeds or offsets are equal.
 */
export function incompressibleBytes(size: number, seed: number): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(size);
  const block = 65536; // getRandomValues fills at most 64 KiB per call
  for (let offset = 0; offset < size; offset += block) {
    const view = bytes.subarray(offset, Math.min(offset + block, size));
    crypto.getRandomValues(view);
    if (view.length >= 8) new DataView(view.buffer, view.byteOffset).setFloat64(0, seed + offset);
  }
  return bytes;
}

export { download, shareOrDownload } from '../export/share-file.ts';
