/**
 * Where each class appears in the app (DECISIONS › Navigation, Phase 5 planning): a tab of its own,
 * an entry on the More page, or neither. This is data, so the UI never names a class: it builds the
 * tab bar and the More page from this table. Every class is placed here or listed in
 * {@link UNLISTED_CLASSES} with the reason, and a test checks that none is forgotten.
 *
 * @packageDocumentation
 */
import { cardClass, controllerClass, deviceClass } from './device-classes.ts';
import { networkSwitchClass, powerClass, safetyCircuitClass } from './equipment-classes.ts';
import { areaClass, networkClass, panelClass, projectClass } from './site-classes.ts';

/** Where a class is reached from. */
export type NavigationPlace = 'tab' | 'more';

/**
 * Names of the icons the UI may show for a class (it maps each to an icon set of its own), so
 * the domain stays free of any icon library.
 */
export const NAVIGATION_ICONS = [
  'panel',
  'device',
  'network',
  'area',
  'power',
  'safety',
  'switch',
  'controller',
] as const;

/** One of {@link NAVIGATION_ICONS}. */
export type NavigationIcon = (typeof NAVIGATION_ICONS)[number];

/** Where one class appears. */
export interface ClassNavigation {
  readonly classId: string;
  readonly place: NavigationPlace;
  /** Its list's name, plural and short ("Panels"), for the tab or the More entry. */
  readonly label: string;
  /** Its URL segment ("panels"), for a tab. Lower-case letters and hyphens. */
  readonly segment: string;
  readonly icon: NavigationIcon;
}

/** Every listed class, tabs in tab order, then More entries in order. */
export const NAVIGATION: readonly ClassNavigation[] = [
  { classId: panelClass.id, place: 'tab', label: 'Panels', segment: 'panels', icon: 'panel' },
  { classId: deviceClass.id, place: 'tab', label: 'Devices', segment: 'devices', icon: 'device' },
  {
    classId: networkClass.id,
    place: 'tab',
    label: 'Networks',
    segment: 'networks',
    icon: 'network',
  },
  { classId: areaClass.id, place: 'more', label: 'Areas', segment: 'areas', icon: 'area' },
  { classId: powerClass.id, place: 'more', label: 'Power', segment: 'power', icon: 'power' },
  {
    classId: safetyCircuitClass.id,
    place: 'more',
    label: 'Safety Circuits',
    segment: 'safety-circuits',
    icon: 'safety',
  },
  {
    classId: networkSwitchClass.id,
    place: 'more',
    label: 'Network Switches',
    segment: 'network-switches',
    icon: 'switch',
  },
  {
    classId: controllerClass.id,
    place: 'more',
    label: 'Controllers',
    segment: 'controllers',
    icon: 'controller',
  },
];

/** Classes with no list of their own, and how they are reached instead. */
export const UNLISTED_CLASSES: Readonly<Record<string, string>> = {
  [projectClass.id]: 'the project list',
  [cardClass.id]: 'its Controller',
};

/**
 * The class the Hierarchy tab starts from: its records are the places other records sit in. Until
 * the Phase 6 tree, the tab lists them and opens each one's records.
 */
export const HIERARCHY_CLASS_ID = areaClass.id;

/** The listed classes in `place`, in order. */
export function navigationIn(place: NavigationPlace): readonly ClassNavigation[] {
  return NAVIGATION.filter((entry) => entry.place === place);
}
