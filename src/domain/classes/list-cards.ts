/**
 * What each class's list card shows by default (DECISIONS › List cards): its colour, the related
 * records it counts, whether it shows a second bar for the records inside it, and the records it
 * links to that it names (a Device's Networks). Every card also shows its thumbnail (or its icon on
 * a tile of its colour), name, Area and Panel, description and completion. A table beside the
 * classes, like the navigation table, so class versions and the catalogue are untouched. Choosing
 * what a card shows comes with the Settings page (Phase 6).
 *
 * @packageDocumentation
 */
import { deviceClass, controllerClass } from './device-classes.ts';
import { networkSwitchClass, powerClass, safetyCircuitClass } from './equipment-classes.ts';
import { areaClass, networkClass, panelClass } from './site-classes.ts';

/** Where a card's counts come from. */
export type CardCountSource =
  /** The records placed in it: its roll-up (an Area or a Panel). */
  | 'contents'
  /** The records that link to it, a child counted as its parent (Devices on a Power supply). */
  | 'links';

/** One class's list card. */
export interface ListCard {
  readonly classId: string;
  /** Its colour, `#rrggbb`: the icon tile and its counts on other cards. */
  readonly colour: string;
  /** The classes counted on the card, in order, and where the counts come from. */
  readonly counts: readonly string[];
  readonly countsFrom: CardCountSource;
  /** A second bar: the completion of the records placed in it (its roll-up). */
  readonly contentsBar: boolean;
  /** Classes of the records it, or its children, link to, named on a line of their own. */
  readonly linked: readonly string[];
}

/** Colour of a class with no card of its own. */
export const DEFAULT_CARD_COLOUR = '#64748b';

const EQUIPMENT = [deviceClass.id, networkSwitchClass.id, controllerClass.id];

/** Every listed class's card. */
export const LIST_CARDS: readonly ListCard[] = [
  {
    classId: areaClass.id,
    colour: '#7c3aed',
    counts: [panelClass.id, powerClass.id, safetyCircuitClass.id, networkClass.id, ...EQUIPMENT],
    countsFrom: 'contents',
    contentsBar: false,
    linked: [],
  },
  {
    classId: panelClass.id,
    colour: '#0891b2',
    counts: [powerClass.id, safetyCircuitClass.id, ...EQUIPMENT],
    countsFrom: 'contents',
    contentsBar: true,
    linked: [],
  },
  {
    classId: powerClass.id,
    colour: '#b45309',
    counts: [deviceClass.id, controllerClass.id],
    countsFrom: 'links',
    contentsBar: false,
    linked: [],
  },
  {
    classId: safetyCircuitClass.id,
    colour: '#dc2626',
    counts: [powerClass.id, deviceClass.id],
    countsFrom: 'links',
    contentsBar: false,
    linked: [],
  },
  {
    classId: networkClass.id,
    colour: '#16a34a',
    counts: EQUIPMENT,
    countsFrom: 'links',
    contentsBar: false,
    linked: [],
  },
  {
    classId: deviceClass.id,
    colour: '#475569',
    counts: [],
    countsFrom: 'links',
    contentsBar: false,
    linked: [networkClass.id],
  },
  {
    classId: networkSwitchClass.id,
    colour: '#0f766e',
    counts: [],
    countsFrom: 'links',
    contentsBar: false,
    linked: [networkClass.id],
  },
  {
    classId: controllerClass.id,
    colour: '#4f46e5',
    counts: [],
    countsFrom: 'links',
    contentsBar: false,
    linked: [networkClass.id],
  },
];

/** The card of `classId`; a class with none gets a plain one (its colour grey, nothing counted). */
export function listCard(classId: string): ListCard {
  return (
    LIST_CARDS.find((card) => card.classId === classId) ?? {
      classId,
      colour: DEFAULT_CARD_COLOUR,
      counts: [],
      countsFrom: 'links',
      contentsBar: false,
      linked: [],
    }
  );
}
