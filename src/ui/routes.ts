/**
 * The app's routes (Phase 5 A1): hash URLs, so neither GitHub Pages nor a later server needs
 * rewrite rules, and the base path stays configurable (DECISIONS › Phase 5 planning). Every screen
 * of a project sits under one of its tabs, so each tab keeps its own stack and back swipe:
 *
 * - `/projects`: the project list
 * - `/p/<project>/<tab>`: a tab's root
 * - `/p/<project>/<tab>/list/<class>`: a class's records
 * - `/p/<project>/<tab>/r/<record>`: a record
 * - `/p/<project>/<tab>/in/<record>`: the records placed in a record (an Area)
 * - `/p/<project>/<tab>/new/<class>`: a new record of a class
 * - `/p/<project>/<tab>/media/<item>`: the media viewer
 *
 * IDs are URL-encoded. Paths here are router paths (after the `#`).
 *
 * @packageDocumentation
 */

/**
 * A tab of the tab bar, by its URL segment: Hierarchy, a class tab (its segment from the domain's
 * navigation table) or More. See `navigation.ts`.
 */
export type TabId = string;

/** The tab a project opens on. */
export const FIRST_TAB: TabId = 'hierarchy';

/** The More tab. */
export const MORE_TAB: TabId = 'more';

/** Route patterns under a project, relative to `/p/:projectId/` (for the tabs' outlet). */
export const TAB_ROUTES = {
  root: '',
  list: 'list/:classId',
  record: 'r/:recordId',
  contents: 'in/:recordId',
  newRecord: 'new/:classId',
  media: 'media/:itemId',
} as const;

const part = (id: string) => encodeURIComponent(id);

/** The project list. */
export function projectsPath(): string {
  return '/projects';
}

/** A project's root (it opens on {@link FIRST_TAB}). */
export function projectPath(projectId: string): string {
  return `/p/${part(projectId)}`;
}

/** The root of `tab` in a project. */
export function tabPath(projectId: string, tab: TabId): string {
  return `${projectPath(projectId)}/${tab}`;
}

/** The records of `classId`, opened from `tab`. */
export function listPath(projectId: string, tab: TabId, classId: string): string {
  return `${tabPath(projectId, tab)}/list/${part(classId)}`;
}

/** A record, opened from `tab`. */
export function recordPath(projectId: string, tab: TabId, recordId: string): string {
  return `${tabPath(projectId, tab)}/r/${part(recordId)}`;
}

/** The records placed in `recordId` (an Area), opened from `tab`. */
export function contentsPath(projectId: string, tab: TabId, recordId: string): string {
  return `${tabPath(projectId, tab)}/in/${part(recordId)}`;
}

/** A new record of `classId`, started from `tab`. */
export function newRecordPath(projectId: string, tab: TabId, classId: string): string {
  return `${tabPath(projectId, tab)}/new/${part(classId)}`;
}

/** The media viewer on `itemId`, opened from `tab`. */
export function mediaPath(projectId: string, tab: TabId, itemId: string): string {
  return `${tabPath(projectId, tab)}/media/${part(itemId)}`;
}
