import { describe, expect, it } from 'vitest';
import { CLASSES } from './class-registry.ts';
import { NAVIGATION, navigationIn, UNLISTED_CLASSES } from './navigation.ts';

describe('navigation', () => {
  it('places every class once: in a tab, on More, or unlisted with a reason', () => {
    const placed = NAVIGATION.map((entry) => entry.classId);
    const unlisted = Object.keys(UNLISTED_CLASSES);
    expect(new Set(placed).size).toBe(placed.length);
    expect(placed.filter((id) => unlisted.includes(id))).toEqual([]);
    expect([...placed, ...unlisted].sort()).toEqual(CLASSES.all.map((c) => c.id).sort());
  });

  it('gives the tabs of the decided tab bar, then the More entries', () => {
    expect(navigationIn('tab').map((entry) => entry.label)).toEqual([
      'Panels',
      'Devices',
      'Networks',
    ]);
    expect(navigationIn('more').map((entry) => entry.label)).toEqual([
      'Areas',
      'Power',
      'Safety Circuits',
      'Network Switches',
      'Controllers',
    ]);
  });

  it('uses distinct URL segments that are safe in a path and are not the fixed tabs', () => {
    const segments = NAVIGATION.map((entry) => entry.segment);
    expect(new Set(segments).size).toBe(segments.length);
    for (const segment of segments) expect(segment).toMatch(/^[a-z]+(-[a-z]+)*$/);
    expect(segments).not.toContain('hierarchy');
    expect(segments).not.toContain('more');
  });
});
