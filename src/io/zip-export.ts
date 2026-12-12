/**
 * The ZIP export, start to finish (Phase 4 B1, B3): the snapshot's media files are listed, photos
 * are re-encoded one at a time when an edge applies ("Reduced size" or the project's resolution
 * cap, DECISIONS › Reduced size), the parts are written, and the data written last describes the
 * files as exported. Originals on the phone are never changed.
 *
 * @packageDocumentation
 */
import {
  exportEdge,
  mayExceedEdge,
  recordValues,
  resolutionCap,
  type MediaItem,
} from '../domain/index.ts';
import type { ExportSnapshot } from '../persistence/export-snapshot.ts';
import type { Manifest } from './format/export-format.ts';
import { buildExport, exportFileName, type ExportDetails } from './json-export.ts';
import {
  exportFiles,
  originalPath,
  writeSplitZip,
  type ExportFile,
  type MissingFile,
  type PartSink,
  type ZipPart,
} from './zip/split-zip.ts';

/** A photo re-encoded for export: a JPEG, upright, with its new pixel size. */
export interface ReducedPhoto {
  readonly blob: Blob;
  readonly width: number;
  readonly height: number;
}

/**
 * Re-encodes a photo to fit `edge` on its longest side, or gives `undefined` to keep the original
 * (it already fits, or cannot be decoded here, such as HEIC in Chrome). The UI layer supplies the
 * browser's canvas version.
 */
export type PhotoReducer = (blob: Blob, edge: number) => Promise<ReducedPhoto | undefined>;

/** What a ZIP export needs besides the snapshot. */
export interface ZipExportInput {
  readonly snapshot: ExportSnapshot;
  readonly details: Omit<ExportDetails, 'media' | 'mediaFiles'>;
  /** The Area the snapshot was read for, if any. */
  readonly areaId?: string;
  readonly readBlob: (key: string) => Promise<Blob | undefined>;
  /** "Reduced size": photos at most `REDUCED_EDGE` px. The project's cap applies either way. */
  readonly reduced?: boolean;
  /** Needed when an edge applies; without one, originals are exported. */
  readonly reduce?: PhotoReducer;
  readonly partBytes?: number;
  readonly openPart?: (number: number) => PartSink;
  readonly onProgress?: (progress: { files: number; bytes: number; part: number }) => void;
}

/** A finished ZIP export. */
export interface ZipExport {
  readonly manifest: Manifest;
  readonly parts: readonly (ZipPart & { readonly fileName: string })[];
  /** Media files whose blob is not stored: their items travel without bytes. */
  readonly missing: readonly MissingFile[];
}

/** `fileName` with its extension changed to `.jpg`. */
function asJpegName(fileName: string): string {
  return `${fileName.replace(/\.[A-Za-z0-9]{1,5}$/, '')}.jpg`;
}

/** The item as described by its re-encoded photo: JPEG, new size, orientation applied. */
function reducedItem(item: MediaItem, photo: ReducedPhoto): MediaItem {
  const rest: MediaItem = { ...item };
  // The encoder drew the photo upright, so no EXIF orientation applies any more.
  delete (rest as { orientation?: number }).orientation;
  return {
    ...rest,
    mime: 'image/jpeg',
    fileName: asJpegName(item.fileName),
    bytes: photo.blob.size,
    width: photo.width,
    height: photo.height,
  };
}

/** Writes a ZIP export of `input.snapshot`, in parts. */
export async function zipExport(input: ZipExportInput): Promise<ZipExport> {
  const { snapshot } = input;
  const cap = resolutionCap(recordValues(snapshot.project));
  const edge = input.reduce === undefined ? undefined : exportEdge(input.reduced ?? false, cap);
  const { files, missing } = await exportFiles(snapshot.media, input.readBlob);
  const reduced = new Map<string, ReducedPhoto>();
  const toReduce = new Map(
    edge === undefined
      ? []
      : snapshot.media
          .filter((item) => item.kind === 'image' && !item.deleted && mayExceedEdge(item, edge))
          .map((item) => [originalPath(item), item] as const),
  );
  const prepared: ExportFile[] = files.map((file) => {
    const item = toReduce.get(file.path);
    if (item === undefined || edge === undefined || input.reduce === undefined) return file;
    const reduce = input.reduce;
    return {
      ...file,
      prepare: async (blob) => {
        const photo = await reduce(blob, edge);
        if (photo === undefined) return blob;
        reduced.set(item.id, photo);
        return photo.blob;
      },
    };
  });
  // Set by `texts`, which the last part always calls (an object, so it is not narrowed away).
  const result: { manifest?: Manifest } = {};
  const parts = await writeSplitZip({
    exportId: input.details.exportId,
    files: prepared,
    mtime: new Date(input.details.exportedAt),
    ...(input.partBytes === undefined ? {} : { partBytes: input.partBytes }),
    ...(input.openPart === undefined ? {} : { openPart: input.openPart }),
    ...(input.onProgress === undefined ? {} : { onProgress: input.onProgress }),
    texts: async () => {
      const media = snapshot.media.map((item) => {
        const photo = reduced.get(item.id);
        return photo === undefined ? item : reducedItem(item, photo);
      });
      const built = await buildExport(
        { ...snapshot, media },
        {
          ...input.details,
          media: edge === undefined ? 'originals' : 'reduced',
          mediaFiles: files.length,
        },
        input.areaId,
      );
      result.manifest = built.manifest;
      return { manifestText: JSON.stringify(built.manifest), dataText: built.dataText };
    },
  });
  const finished = result.manifest;
  if (finished === undefined) throw new Error('Export finished without a manifest');
  const at = new Date(input.details.exportedAt);
  const count = parts.length;
  const pad = (n: number) => String(n).padStart(2, '0');
  return {
    manifest: finished,
    missing,
    parts: parts.map((part) => ({
      ...part,
      fileName: exportFileName(
        finished,
        at,
        count === 1 ? '.atlas.zip' : `-part-${pad(part.number)}-of-${pad(count)}.atlas.zip`,
      ),
    })),
  };
}
