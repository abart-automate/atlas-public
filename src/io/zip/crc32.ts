/**
 * CRC-32 (the ZIP and PNG polynomial, 0xEDB88320), computed piece by piece so a large file never
 * has to be in memory at once. fflate keeps its own CRC private, so the export lists its own in
 * each part's `part.json` and the import checks against it.
 *
 * @packageDocumentation
 */

const TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let bit = 0; bit < 8; bit += 1) c = c & 1 ? 0xed_b8_83_20 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

/** A running CRC-32: `update` with each piece in order, then `value`. */
export class Crc32 {
  #crc = 0xff_ff_ff_ff;

  /** Adds `bytes` to the checksum. */
  update(bytes: Uint8Array): void {
    let crc = this.#crc;
    for (const byte of bytes) {
      // The index is always 0–255, so the table holds it.
      crc = (TABLE[(crc ^ byte) & 0xff] as number) ^ (crc >>> 8);
    }
    this.#crc = crc;
  }

  /** The CRC-32 of everything added so far, as an unsigned 32-bit number. */
  value(): number {
    return (this.#crc ^ 0xff_ff_ff_ff) >>> 0;
  }
}

/** The CRC-32 of `bytes`. */
export function crc32(bytes: Uint8Array): number {
  const crc = new Crc32();
  crc.update(bytes);
  return crc.value();
}
