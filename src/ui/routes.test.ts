import { describe, expect, it } from 'vitest';
import {
  contentsPath,
  listPath,
  mediaPath,
  childParentOf,
  newChildPath,
  newRecordPath,
  projectPath,
  projectsPath,
  recordPath,
  tabPath,
} from './routes.ts';

describe('routes', () => {
  it('builds every path under its project and tab', () => {
    expect(projectsPath()).toBe('/projects');
    expect(projectPath('p1')).toBe('/p/p1');
    expect(tabPath('p1', 'devices')).toBe('/p/p1/devices');
    expect(listPath('p1', 'more', 'power')).toBe('/p/p1/more/list/power');
    expect(recordPath('p1', 'devices', 'd1')).toBe('/p/p1/devices/r/d1');
    expect(contentsPath('p1', 'hierarchy', 'a1')).toBe('/p/p1/hierarchy/in/a1');
    expect(newRecordPath('p1', 'panels', 'panel')).toBe('/p/p1/panels/new/panel');
    expect(mediaPath('p1', 'devices', 'm1')).toBe('/p/p1/devices/media/m1');
  });

  it('names the parent of a new child in the query, and reads it back', () => {
    const path = newChildPath('p1', 'more', 'card', { recordId: 'r 1', path: 'cards' });
    expect(path).toBe('/p/p1/more/new/card?parent=r+1&field=cards');
    expect(childParentOf(path.slice(path.indexOf('?')))).toEqual({
      recordId: 'r 1',
      path: 'cards',
    });
    expect(childParentOf('')).toBeUndefined();
    expect(childParentOf('?parent=r1')).toBeUndefined();
    expect(childParentOf('?parent=&field=cards')).toBeUndefined();
  });

  it('encodes IDs, so any ID stays one path segment', () => {
    expect(recordPath('a/b', 'devices', 'x y#?')).toBe('/p/a%2Fb/devices/r/x%20y%23%3F');
  });
});
