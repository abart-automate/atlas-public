import { describe, expect, it } from 'vitest';
import { NAVIGATION_ICONS } from '../domain/index.ts';
import { APP_TABS, MORE_CLASSES, NAVIGATION_ICON_IMAGES } from './navigation.ts';

describe('app navigation', () => {
  it('builds the decided tab bar from the class data', () => {
    expect(APP_TABS.map((tab) => [tab.id, tab.label])).toEqual([
      ['hierarchy', 'Hierarchy'],
      ['panels', 'Panels'],
      ['devices', 'Devices'],
      ['networks', 'Networks'],
      ['more', 'More'],
    ]);
    expect(APP_TABS.filter((tab) => tab.classId !== undefined)).toHaveLength(3);
  });

  it('lists the More classes, and has an icon for every icon name', () => {
    expect(MORE_CLASSES.map((entry) => entry.label)).toContain('Controllers');
    for (const name of NAVIGATION_ICONS) expect(NAVIGATION_ICON_IMAGES[name]).toMatch(/^data:/);
  });
});
