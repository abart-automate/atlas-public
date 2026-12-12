/**
 * Staging export parts in IndexedDB while they are written (DECISIONS › Export parts): a part's
 * ZIP bytes are stored in pieces of {@link STAGE_BYTES}, and the finished part is a Blob made of
 * the stored pieces, which the browser keeps on disk. Spike C6 showed a 500 MB part held in
 * memory ends the page on an iPhone 14, while staged parts do not.
 *
 * @packageDocumentation
 */
import type { AtlasDatabase } from './database.ts';

/** Size of one staged piece. */
export const STAGE_BYTES = 8 * 1024 * 1024;

/** Where one part's bytes go: the shape the ZIP writer takes (`PartSink` in io). */
export interface StagedPartSink {
  push(chunk: Uint8Array): void;
  drain(): Promise<void>;
  finish(): Promise<Blob>;
}

/** The key of piece `piece` of part `part` of export `exportId`, sorting in order. */
function pieceKey(exportId: string, part: number, piece: number): string {
  return `${exportId}/${String(part).padStart(4, '0')}/${String(piece).padStart(6, '0')}`;
}

/**
 * A sink that stages part `part` of export `exportId`. `stageBytes` is for tests. A failed write
 * is thrown from the next `drain` or from `finish`.
 */
export function stagedPartSink(
  db: AtlasDatabase,
  exportId: string,
  part: number,
  stageBytes = STAGE_BYTES,
): StagedPartSink {
  let pending: Uint8Array[] = [];
  let pendingBytes = 0;
  const pieces: Blob[] = [];
  let writes: Promise<void> = Promise.resolve();

  const flush = () => {
    if (pending.length === 0) return;
    const blob = new Blob(pending as BlobPart[]);
    pending = [];
    pendingBytes = 0;
    const index = pieces.length;
    pieces.push(blob);
    const key = pieceKey(exportId, part, index);
    // Swap the in-memory piece for the stored one, which the browser can keep on disk.
    writes = writes.then(async () => {
      await db.exportStaging.put({ key, exportId, blob });
      const stored = await db.exportStaging.get(key);
      if (stored !== undefined) pieces[index] = stored.blob;
    });
  };

  return {
    push(chunk) {
      pending.push(chunk);
      pendingBytes += chunk.length;
      if (pendingBytes >= stageBytes) flush();
    },
    async drain() {
      await writes;
    },
    async finish() {
      flush();
      await writes;
      return new Blob(pieces, { type: 'application/zip' });
    },
  };
}

/** Deletes the staged pieces of `exportId`, or of every export when it is omitted. */
export async function clearStaging(db: AtlasDatabase, exportId?: string): Promise<void> {
  if (exportId === undefined) await db.exportStaging.clear();
  else await db.exportStaging.where('exportId').equals(exportId).delete();
}
