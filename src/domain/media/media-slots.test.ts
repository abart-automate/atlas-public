import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { CLASSES } from '../classes/class-registry.ts';
import { panelClass } from '../classes/site-classes.ts';
import {
  mediaSlotsOf,
  slotIds,
  summaryThumbnail,
  withMediaAdded,
  withMediaMoved,
  withMediaRemoved,
  type ThumbnailCandidate,
} from './media-slots.ts';

describe('mediaSlotsOf', () => {
  it('lists a class media slots in form order, other media last', () => {
    expect(mediaSlotsOf(panelClass.fields).map((slot) => slot.path)).toEqual([
      'doorsClosed',
      'doorsOpen',
      'nameplatePhoto',
      'interior',
      'otherMedia',
    ]);
  });

  it('gives every class at least the other media slot', () => {
    for (const definition of CLASSES.all) {
      expect(mediaSlotsOf(definition.fields).map((slot) => slot.path)).toContain('otherMedia');
    }
  });

  it('finds slots inside groups', () => {
    const slots = mediaSlotsOf([
      {
        id: 'nameplate',
        type: 'group',
        label: 'Nameplate',
        required: false,
        hidden: false,
        fields: [
          {
            id: 'shot',
            type: 'mediaSlot',
            label: 'Shot',
            accepts: ['image'],
            required: true,
            hidden: false,
            minCount: 2,
          },
        ],
      },
    ]);
    expect(slots.map((slot) => [slot.path, slot.field.minCount])).toEqual([['nameplate.shot', 2]]);
  });
});

describe('slotIds', () => {
  it('reads the IDs at a path and ignores anything malformed', () => {
    expect(slotIds({ otherMedia: ['a', 'b'] }, 'otherMedia')).toEqual(['a', 'b']);
    expect(slotIds({ g: { shot: ['a', 3, null, 'b'] } }, 'g.shot')).toEqual(['a', 'b']);
    expect(slotIds({ otherMedia: 'a' }, 'otherMedia')).toEqual([]);
    expect(slotIds({}, 'otherMedia')).toEqual([]);
  });
});

describe('slot list changes', () => {
  const ids = fc.uniqueArray(fc.string({ minLength: 1, maxLength: 4 }), { maxLength: 8 });

  it('adds in order and never lists an ID twice', () => {
    expect(withMediaAdded(['a'], ['b', 'a', 'c', 'b'])).toEqual(['a', 'b', 'c']);
    fc.assert(
      fc.property(ids, ids, (list, added) => {
        const next = withMediaAdded(list, added);
        expect(new Set(next).size).toBe(next.length);
        expect(next.slice(0, list.length)).toEqual(list);
      }),
    );
  });

  it('removes one ID and keeps the rest in order', () => {
    expect(withMediaRemoved(['a', 'b', 'c'], 'b')).toEqual(['a', 'c']);
    expect(withMediaRemoved(['a'], 'z')).toEqual(['a']);
  });

  it('moves an ID to a position, clamped to the list', () => {
    expect(withMediaMoved(['a', 'b', 'c'], 'c', 0)).toEqual(['c', 'a', 'b']);
    expect(withMediaMoved(['a', 'b', 'c'], 'a', 1)).toEqual(['b', 'a', 'c']);
    expect(withMediaMoved(['a', 'b', 'c'], 'a', 99)).toEqual(['b', 'c', 'a']);
    expect(withMediaMoved(['a', 'b', 'c'], 'b', -5)).toEqual(['b', 'a', 'c']);
    expect(withMediaMoved(['a', 'b'], 'z', 0)).toEqual(['a', 'b']);
  });

  it('keeps the same IDs whatever the move', () => {
    fc.assert(
      fc.property(
        ids.filter((list) => list.length > 0),
        fc.nat(),
        fc.integer({ min: -3, max: 12 }),
        (list, pick, to) => {
          const id = list[pick % list.length] ?? '';
          const next = withMediaMoved(list, id, to);
          expect([...next].sort()).toEqual([...list].sort());
          expect(next.indexOf(id)).toBe(Math.min(Math.max(0, to), list.length - 1));
        },
      ),
    );
  });
});

describe('summaryThumbnail', () => {
  const items: Record<string, ThumbnailCandidate> = {
    vid: { kind: 'video', thumbKey: 't-vid', deleted: false },
    gone: { kind: 'image', thumbKey: 't-gone', deleted: true },
    bare: { kind: 'image', deleted: false },
    p1: { kind: 'image', thumbKey: 't-p1', deleted: false },
    p2: { kind: 'image', thumbKey: 't-p2', deleted: false },
  };
  const itemOf = (id: string) => items[id];

  it('takes the first live image with a thumbnail, in slot order', () => {
    const values = {
      doorsClosed: ['vid', 'gone', 'bare', 'missing'],
      doorsOpen: ['p2'],
      interior: ['p1'],
    };
    expect(summaryThumbnail(panelClass.fields, values, itemOf)).toBe('t-p2');
    expect(
      summaryThumbnail(panelClass.fields, { otherMedia: ['p1'], interior: ['p2'] }, itemOf),
    ).toBe('t-p2');
  });

  it('gives none when no slot holds a usable image', () => {
    expect(
      summaryThumbnail(panelClass.fields, { doorsClosed: ['vid', 'gone'] }, itemOf),
    ).toBeUndefined();
    expect(summaryThumbnail(panelClass.fields, {}, itemOf)).toBeUndefined();
  });
});
