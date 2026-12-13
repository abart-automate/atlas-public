import { describe, expect, it } from 'vitest';
import {
  isTabId,
  listPath,
  mediaPath,
  newRecordPath,
  projectPath,
  projectsPath,
  recordPath,
  tabPath,
  TAB_IDS,
} from './routes.ts';

describe('routes', () => {
  it('builds every path under its project and tab', () => {
    expect(projectsPath()).toBe('/projects');
    expect(projectPath('p1')).toBe('/p/p1');
    expect(tabPath('p1', 'devices')).toBe('/p/p1/devices');
    expect(listPath('p1', 'more', 'power')).toBe('/p/p1/more/list/power');
    expect(recordPath('p1', 'devices', 'd1')).toBe('/p/p1/devices/r/d1');
    expect(newRecordPath('p1', 'panels', 'panel')).toBe('/p/p1/panels/new/panel');
    expect(mediaPath('p1', 'devices', 'm1')).toBe('/p/p1/devices/media/m1');
  });

  it('encodes IDs, so any ID stays one path segment', () => {
    expect(recordPath('a/b', 'devices', 'x y#?')).toBe('/p/a%2Fb/devices/r/x%20y%23%3F');
  });

  it('knows the tabs in order', () => {
    expect(TAB_IDS).toEqual(['hierarchy', 'panels', 'devices', 'networks', 'more']);
    expect(isTabId('devices')).toBe(true);
    expect(isTabId('records')).toBe(false);
    expect(isTabId(undefined)).toBe(false);
  });
});
