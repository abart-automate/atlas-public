/**
 * Resolves the URL path the app is served under. GitHub Pages serves it at `/<repo>/`, an
 * internal server may use another path, and local development uses `/`; the value comes from the
 * `VITE_BASE` environment variable so it is never hard-coded (CLAUDE.md › Platform facts).
 *
 * @packageDocumentation
 */

/** Base path used when `VITE_BASE` is unset or blank. */
export const DEFAULT_BASE_PATH = '/';

/**
 * Normalises a configured base path to the form Vite, the web app manifest and the service
 * worker scope expect: starting and ending with exactly one `/` (e.g. `atlas` → `/atlas/`).
 * Blank or missing input gives {@link DEFAULT_BASE_PATH}.
 *
 * @throws If the value is a full URL or contains `?`, `#`, `..` or a backslash: those would
 *   silently produce a wrong scope, so the build fails instead.
 */
export function resolveBasePath(raw: string | undefined): string {
  const value = raw?.trim() ?? '';
  if (value === '') return DEFAULT_BASE_PATH;
  // A scheme (`https:`) or a protocol-relative host (`//cdn.example.com`) means a URL, not a path.
  if (/^[a-z][a-z0-9+.-]*:/i.test(value) || /^\/\/[^/]/.test(value)) {
    throw new Error(`VITE_BASE must be a path such as /atlas/, not a URL: "${value}"`);
  }
  if (/[?#\\]/.test(value) || value.split('/').includes('..')) {
    throw new Error(`VITE_BASE must be a plain path without ?, #, \\ or "..": "${value}"`);
  }
  const segments = value.split('/').filter((segment) => segment !== '');
  return segments.length === 0 ? DEFAULT_BASE_PATH : `/${segments.join('/')}/`;
}
