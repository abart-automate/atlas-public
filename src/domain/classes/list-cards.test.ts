import { describe, expect, it } from 'vitest';
import { CLASSES } from './class-registry.ts';
import { DEFAULT_CARD_COLOUR, LIST_CARDS, listCard } from './list-cards.ts';
import { NAVIGATION } from './navigation.ts';

describe('list cards', () => {
  it('give every listed class one card, and no other class', () => {
    const cards = LIST_CARDS.map((card) => card.classId);
    expect(new Set(cards).size).toBe(cards.length);
    expect([...cards].sort()).toEqual(NAVIGATION.map((entry) => entry.classId).sort());
  });

  it('count and name only real classes, with distinct colours', () => {
    const ids = CLASSES.all.map((c) => c.id);
    for (const card of LIST_CARDS) {
      for (const id of [...card.counts, ...card.linked]) expect(ids, card.classId).toContain(id);
      expect(card.colour).toMatch(/^#[0-9a-f]{6}$/);
    }
    const colours = LIST_CARDS.map((card) => card.colour);
    expect(new Set([...colours, DEFAULT_CARD_COLOUR]).size).toBe(colours.length + 1);
  });

  it('show a contents bar only where counts come from the contents', () => {
    for (const card of LIST_CARDS.filter((c) => c.contentsBar)) {
      expect(card.countsFrom).toBe('contents');
    }
    expect(listCard('panel').contentsBar).toBe(true);
  });

  it('give a class with no card a plain one', () => {
    expect(listCard('card')).toEqual({
      classId: 'card',
      colour: DEFAULT_CARD_COLOUR,
      counts: [],
      countsFrom: 'links',
      contentsBar: false,
      linked: [],
    });
  });
});
