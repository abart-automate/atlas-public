/**
 * Windows drive-letter case for Vitest. Vitest's workers load Vitest from a path built from the
 * working directory, while Vite reports the project root with an upper-case drive letter. When the
 * working directory has a lower-case one (`c:\repo`), Vitest's own imports resolve to a second URL
 * of the same file, Node loads a second copy, and every suite fails at its first `describe` with
 * "Cannot read properties of undefined (reading 'config')". Starting Vitest from the upper-case
 * spelling of the same directory avoids it.
 *
 * @packageDocumentation
 */

/** A Windows path that starts with a lower-case drive letter, such as `c:\repo`. */
const LOWER_DRIVE = /^[a-z]:/;

/** Whether `path` starts with a lower-case Windows drive letter. */
export function hasLowerDriveLetter(path: string): boolean {
  return LOWER_DRIVE.test(path);
}

/** `path` with its Windows drive letter in upper case (`c:\repo` → `C:\repo`); others unchanged. */
export function upperDriveLetter(path: string): string {
  return hasLowerDriveLetter(path) ? path.charAt(0).toUpperCase() + path.slice(1) : path;
}
