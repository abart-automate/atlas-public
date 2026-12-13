/**
 * The tab bar and the More page's class entries, built from the domain's navigation table
 * (`NAVIGATION`), so the UI never names a class (Phase 5 A5). Hierarchy and More are the app's own
 * tabs; the class tabs sit between them (DECISIONS › Navigation).
 *
 * @packageDocumentation
 */
import {
  albumsOutline,
  ellipsisHorizontal,
  flashOutline,
  gitNetworkOutline,
  gridOutline,
  hardwareChipOutline,
  layersOutline,
  mapOutline,
  serverOutline,
  shieldCheckmarkOutline,
} from 'ionicons/icons';
import { navigationIn, type NavigationIcon } from '../domain/index.ts';
import { FIRST_TAB, MORE_TAB } from './routes.ts';

/** The icon shown for each of the domain's navigation icon names. */
export const NAVIGATION_ICON_IMAGES: Readonly<Record<NavigationIcon, string>> = {
  panel: gridOutline,
  device: hardwareChipOutline,
  network: gitNetworkOutline,
  area: mapOutline,
  power: flashOutline,
  safety: shieldCheckmarkOutline,
  switch: albumsOutline,
  controller: serverOutline,
};

/** One tab of the tab bar. */
export interface AppTab {
  /** Its URL segment and Ionic tab name. */
  readonly id: string;
  readonly label: string;
  /** Ionicons SVG data URL. */
  readonly icon: string;
  /** The class it lists, for a class tab. */
  readonly classId?: string;
}

/** The tab bar, in order: Hierarchy, the class tabs, More. */
export const APP_TABS: readonly AppTab[] = [
  { id: FIRST_TAB, label: 'Hierarchy', icon: layersOutline },
  ...navigationIn('tab').map((entry) => ({
    id: entry.segment,
    label: entry.label,
    icon: NAVIGATION_ICON_IMAGES[entry.icon],
    classId: entry.classId,
  })),
  { id: MORE_TAB, label: 'More', icon: ellipsisHorizontal },
];

/** The classes listed on the More page, in order, with their icons. */
export const MORE_CLASSES = navigationIn('more').map((entry) => ({
  ...entry,
  image: NAVIGATION_ICON_IMAGES[entry.icon],
}));
