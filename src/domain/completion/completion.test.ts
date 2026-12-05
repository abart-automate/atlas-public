import { describe, expect, it } from 'vitest';
import { cardClass, controllerClass } from '../classes/device-classes.ts';
import { panelClass } from '../classes/site-classes.ts';
import type { FieldDefinition } from '../fields/field-definition.ts';
import { defineClass, include, nest, type SharedGroup } from '../schema/define-class.ts';
import { effectiveDefinition } from '../schema/requirement-overrides.ts';
import {
  completionPercent,
  NOTHING_REQUIRED,
  recordCompletion,
  sumCompletion,
} from './completion.ts';

const field = (id: string, required = true): FieldDefinition => ({
  id,
  type: 'text',
  label: id,
  required,
  hidden: false,
});
const identity: SharedGroup = {
  id: 'identity',
  label: 'General',
  version: 1,
  fields: [field('name'), field('notes', false)],
};
const media: SharedGroup = {
  id: 'media',
  label: 'Media',
  version: 1,
  fields: [
    {
      id: 'photos',
      type: 'mediaSlot',
      label: 'Photos',
      accepts: ['image'],
      required: true,
      hidden: false,
      minCount: 2,
    },
  ],
};
const thing = defineClass({
  id: 'thing',
  label: 'Thing',
  version: 1,
  parts: [
    include(identity),
    {
      id: 'kind',
      type: 'enum',
      label: 'Kind',
      options: [
        { value: 'a', label: 'A' },
        { value: 'b', label: 'B' },
      ],
      required: false,
      hidden: false,
    },
    { ...field('onlyA'), when: { path: 'kind', values: ['a'] } },
    { ...field('secret'), hidden: true },
    { id: 'links', type: 'derived', label: 'Links', required: true, hidden: false },
    nest('rating', 'Rating', [field('volts'), field('phase'), field('note', false)]),
    nest('config', 'Config', [field('baud'), field('parity', false)], { required: true }),
    include(media),
  ],
});

const sections = (data: unknown) =>
  Object.fromEntries(
    recordCompletion(thing, data).sections.map(({ id, done, total }) => [
      id,
      `${String(done)}/${String(total)}`,
    ]),
  );

describe('recordCompletion', () => {
  it('counts each required field once, per section and in total', () => {
    expect(recordCompletion(thing, {})).toMatchObject({ done: 0, total: 5 });
    expect(sections({})).toEqual({
      identity: '0/1',
      details: '0/0',
      rating: '0/2',
      config: '0/1',
      media: '0/1',
    });
  });

  it('counts a required group as one item, complete when its own required fields are', () => {
    expect(sections({ config: { baud: '9600' } }).config).toBe('1/1');
    expect(sections({ config: { parity: 'even' } }).config).toBe('0/1');
  });

  it('counts the required fields of an optional group one by one', () => {
    expect(sections({ rating: { volts: '480', note: 'x' } }).rating).toBe('1/2');
    expect(sections({ rating: 'not a group' }).rating).toBe('0/2');
  });

  it('counts a media slot complete at its minimum', () => {
    expect(sections({ photos: ['m1'] }).media).toBe('0/1');
    expect(sections({ photos: ['m1', 'm2'] }).media).toBe('1/1');
  });

  it('counts conditional fields only while they apply, and never hidden or derived ones', () => {
    expect(sections({ kind: 'a' }).details).toBe('0/1');
    expect(sections({ kind: 'a', onlyA: 'yes' }).details).toBe('1/1');
    expect(sections({ kind: 'b', onlyA: 'yes' }).details).toBe('0/0');
  });

  it('treats invalid values and non-object data as incomplete', () => {
    expect(recordCompletion(thing, { name: 5 })).toMatchObject({ done: 0, total: 5 });
    expect(recordCompletion(thing, null)).toMatchObject({ done: 0, total: 5 });
  });

  it("follows the user's required overrides through the effective definition", () => {
    const { definition } = effectiveDefinition(thing, {
      'thing.name': { required: false },
      'thing.notes': { required: true },
      'thing.photos': { minCount: 1 },
    });
    expect(recordCompletion(definition, { notes: 'n', photos: ['m1'] })).toMatchObject({
      done: 2,
      total: 5,
    });
  });
});

describe('completion of shipped classes', () => {
  it('counts the Panel items in the data model table', () => {
    const counts = recordCompletion(panelClass, {
      name: 'MCC-1',
      nameplate: { voltage: { value: 480, unit: 'V' }, nemaRating: 'type12' },
      doorsClosed: ['m1'],
    });
    expect(counts).toMatchObject({ done: 4, total: 11 });
    expect(counts.sections.map(({ id, total }) => [id, total])).toEqual([
      ['placement', 1],
      ['identity', 1],
      ['details', 0],
      ['nameplate', 4],
      ['physicalSizing', 1],
      ['mediaSet', 4],
    ]);
  });

  it('counts Card items by card type', () => {
    expect(recordCompletion(cardClass, {}).total).toBe(6);
    expect(recordCompletion(cardClass, { type: 'io' }).total).toBe(7);
    expect(recordCompletion(cardClass, { type: 'network' })).toMatchObject({ done: 1, total: 7 });
  });
});

describe('children roll-up', () => {
  const cards: Record<string, unknown> = {
    c1: { type: 'io', name: 'Slot 1', ioType: 'digital' },
    c2: { type: 'network', name: 'Slot 2' },
  };
  const childCompletion = (id: string) =>
    id in cards ? recordCompletion(cardClass, cards[id]) : undefined;
  const details = (completion: ReturnType<typeof recordCompletion>) =>
    completion.sections.find((section) => section.id === 'details');

  it("adds a Controller's Cards' required items to its own", () => {
    const data = { name: 'Rack 1', cards: ['c1', 'c2'] };
    const own = recordCompletion(controllerClass, data);
    expect(own).toMatchObject({ done: 2, total: 7 });
    const rolled = recordCompletion(controllerClass, data, {}, childCompletion);
    expect(rolled).toMatchObject({ done: 2 + 3 + 2, total: 7 + 7 + 7 });
    expect(details(rolled)).toMatchObject({ done: 1 + 3 + 2, total: 1 + 7 + 7 });
  });

  it('adds nothing for unknown or repeated children', () => {
    const rolled = recordCompletion(
      controllerClass,
      { cards: ['c1', 'c1', 'gone'] },
      {},
      childCompletion,
    );
    expect(details(rolled)).toMatchObject({ done: 0 + 3, total: 1 + 7 });
    expect(recordCompletion(controllerClass, { cards: 'c1' }, {}, childCompletion).total).toBe(7);
  });

  it('finds children inside a group too', () => {
    const rack = defineClass({
      id: 'rack',
      label: 'Rack',
      version: 1,
      parts: [
        nest('slots', 'Slots', [
          {
            id: 'cards',
            type: 'children',
            label: 'Cards',
            childClass: 'card',
            required: false,
            hidden: false,
          },
        ]),
      ],
    });
    expect(
      recordCompletion(rack, { slots: { cards: ['c2', 5] } }, {}, childCompletion),
    ).toMatchObject({ done: 2, total: 7 });
  });
});

describe('completion arithmetic', () => {
  it('sums and rounds down, so 100% means done', () => {
    expect(sumCompletion([])).toEqual(NOTHING_REQUIRED);
    expect(
      sumCompletion([
        { done: 1, total: 2 },
        { done: 3, total: 4 },
      ]),
    ).toEqual({ done: 4, total: 6 });
    expect(completionPercent({ done: 0, total: 0 })).toBe(100);
    expect(completionPercent({ done: 199, total: 200 })).toBe(99);
    expect(completionPercent({ done: 2, total: 3 })).toBe(66);
  });
});
