import { describe, expect, it } from 'vitest';
import { CLASSES } from '../classes/class-registry.ts';
import { areaScope, type ScopeRecord } from './export-scope.ts';

function record(id: string, classId: string, data: Record<string, unknown> = {}): ScopeRecord {
  return { id, classId, data, userData: {} };
}

const definitionOf = (classId: string) => CLASSES.get(classId);

/** A small plant: Area a1 with sub-Area a2 (and a2's own sub-Area a3), Area b1 apart. */
const plant: ScopeRecord[] = [
  record('p1', 'project', { name: 'Plant' }),
  record('a1', 'area', { name: 'Line 1' }),
  record('a2', 'area', { name: 'Cell', parentArea: ['a1'] }),
  record('a3', 'area', { name: 'Station', parentArea: ['a2'] }),
  record('b1', 'area', { name: 'Line 2' }),
  record('pn1', 'panel', { name: 'MCC', area: ['a3'] }),
  record('pn2', 'panel', { name: 'Other', area: ['b1'] }),
  // Placed by Panel only.
  record('d1', 'device', { name: 'VFD', panel: ['pn1'], power: ['pw1'] }),
  record('c1', 'controller', { name: 'PLC', area: ['a2'], cards: ['k1'] }),
  record('k1', 'card', {
    name: 'Ethernet card',
    type: 'network',
    ports: [{ id: 'port1', number: '1', networkId: 'n1', params: {} }],
  }),
  // Outside the Area, linked to from inside: comes along, with its own links.
  record('pw1', 'power', { name: 'PSU', area: ['b1'], panel: ['pn2'] }),
  record('n1', 'network', { name: 'Plant LAN', protocol: 'ethernet' }),
  record('d2', 'device', { name: 'Elsewhere', area: ['b1'] }),
  // Unknown class: placed by its keys, links to nothing.
  record('x1', 'retiredClass', { name: 'Old', area: ['a1'], panel: ['pn2'] }),
];

describe('areaScope', () => {
  it('takes the Area, its sub-Areas, what sits in them and what they link to', () => {
    const scope = areaScope('a1', 'p1', plant, definitionOf);
    expect([...scope].sort()).toEqual(
      ['p1', 'a1', 'a2', 'a3', 'pn1', 'd1', 'c1', 'k1', 'pw1', 'n1', 'x1', 'pn2', 'b1'].sort(),
    );
    expect(scope.has('d2')).toBe(false);
  });

  it('follows linked records onward (Power → its Panel → its Area), never back in', () => {
    const scope = areaScope('a3', 'p1', plant, definitionOf);
    expect([...scope].sort()).toEqual(
      ['p1', 'a3', 'a2', 'a1', 'pn1', 'd1', 'pw1', 'pn2', 'b1'].sort(),
    );
    expect(scope.has('c1')).toBe(false);
  });

  it('survives a nesting cycle and ignores links to records it does not have', () => {
    const looped = [
      record('p1', 'project'),
      record('a1', 'area', { parentArea: ['a2'] }),
      record('a2', 'area', { parentArea: ['a1'] }),
      record('d1', 'device', { area: ['a2'], power: ['missing'] }),
    ];
    expect([...areaScope('a1', 'p1', looped, definitionOf)].sort()).toEqual([
      'a1',
      'a2',
      'd1',
      'p1',
    ]);
  });

  it('leaves out an Area or project record that is not there', () => {
    expect([...areaScope('gone', 'p9', plant, definitionOf)]).toEqual([]);
  });
});
