import { describe, expect, it } from 'vitest';
import { cardLocation, completionTone } from './list-card.tsx';

describe('list card helpers', () => {
  it('join the Area and Panel names, naming a blank one Unnamed', () => {
    const facts = { counts: {}, linked: [] };
    expect(cardLocation({ ...facts, areaName: 'Line 1', panelName: 'MCC-1' })).toBe(
      'Line 1 / MCC-1',
    );
    expect(cardLocation({ ...facts, panelName: '' })).toBe('Unnamed');
    expect(cardLocation({ ...facts, areaName: 'Line 1' })).toBe('Line 1');
    expect(cardLocation(facts)).toBeUndefined();
    expect(cardLocation(undefined)).toBeUndefined();
  });

  it('colour completion red under half, amber until done, green when done', () => {
    expect(completionTone(0)).toBe('danger');
    expect(completionTone(49)).toBe('danger');
    expect(completionTone(50)).toBe('warning');
    expect(completionTone(99)).toBe('warning');
    expect(completionTone(100)).toBe('success');
  });
});
