import { describe, expect, it } from 'vitest';
import { defineClass } from '../schema/define-class.ts';
import { linkKey, recordLinks, rewriteLink } from './record-links.ts';

const shown = { required: false, hidden: false } as const;

/** A class with every kind of link, one of them in a group and one conditional. */
const rack = defineClass({
  id: 'rack',
  label: 'Rack',
  version: 1,
  parts: [
    { id: 'linked', type: 'boolean', label: 'Linked', ...shown },
    { id: 'area', type: 'reference', label: 'Area', target: 'area', multiple: false, ...shown },
    { id: 'cards', type: 'children', label: 'Cards', childClass: 'card', ...shown },
    { id: 'switchPorts', type: 'switchPorts', label: 'Switch ports', ...shown },
    { id: 'ports', type: 'ports', label: 'Ports', ...shown },
    {
      id: 'power',
      type: 'group',
      label: 'Power',
      ...shown,
      fields: [
        {
          id: 'source',
          type: 'reference',
          label: 'Source',
          target: 'power',
          multiple: true,
          ...shown,
        },
      ],
    },
    {
      id: 'uplink',
      type: 'reference',
      label: 'Uplink',
      target: 'rack',
      multiple: false,
      ...shown,
      when: { path: 'linked', values: [true] },
    },
  ],
});

describe('recordLinks', () => {
  it('reads every reference, child, linked switch port and port Network, once each', () => {
    const links = recordLinks(rack, {
      area: ['a1'],
      cards: ['c1', 'c2', 'c1'],
      power: { source: ['pw1'] },
      switchPorts: [
        { id: 'r1', number: '1', link: { recordId: 'd1', portId: 'e1' } },
        { id: 'r2', number: '2' },
      ],
      ports: [
        { id: 'e1', number: '1', networkId: 'n1', params: {} },
        { id: 'e2', number: '2', networkId: '', params: {} },
        { id: 'e3', number: '3', networkId: 'n1', params: {} },
        { number: '4', networkId: 'n1' },
        'junk',
      ],
    });
    expect(links).toEqual([
      { kind: 'reference', fromPath: 'area', toRecordId: 'a1' },
      { kind: 'children', fromPath: 'cards', toRecordId: 'c1' },
      { kind: 'children', fromPath: 'cards', toRecordId: 'c2' },
      {
        kind: 'switchPort',
        fromPath: 'switchPorts',
        fromRowId: 'r1',
        toRecordId: 'd1',
        toPortId: 'e1',
      },
      { kind: 'portNetwork', fromPath: 'ports', fromRowId: 'e1', toRecordId: 'n1' },
      { kind: 'portNetwork', fromPath: 'ports', fromRowId: 'e3', toRecordId: 'n1' },
      { kind: 'reference', fromPath: 'power.source', toRecordId: 'pw1' },
    ]);
    expect(links.map(linkKey)).toEqual([
      'area||a1|',
      'cards||c1|',
      'cards||c2|',
      'switchPorts|r1|d1|e1',
      'ports|e1|n1|',
      'ports|e3|n1|',
      'power.source||pw1|',
    ]);
  });

  it('skips fields that do not apply and malformed values', () => {
    expect(recordLinks(rack, { uplink: ['k2'] })).toEqual([]);
    expect(recordLinks(rack, { linked: true, uplink: ['k2'] })).toHaveLength(1);
    expect(
      recordLinks(rack, {
        area: 'a1',
        cards: [3],
        switchPorts: [
          null,
          { number: '1', link: { recordId: 'd1', portId: 'e1' } },
          { id: 'r1', link: 'd1' },
          { id: 'r2', link: { recordId: 'd1' } },
        ],
      }),
    ).toEqual([]);
  });
});

describe('rewriteLink', () => {
  const values = {
    area: ['a1'],
    cards: ['c1', 'c2'],
    power: { source: ['pw1', 'pw2'] },
    switchPorts: [
      { id: 'r1', number: '1', link: { recordId: 'd1', portId: 'e1' } },
      { id: 'r2', number: '2', link: { recordId: 'd1', portId: 'e2' } },
      { id: 'r3', number: '3', link: { recordId: 'd2', portId: 'e1' } },
      'junk',
    ],
    ports: [
      { id: 'e1', number: '1', networkId: 'n1', params: {} },
      { id: 'e2', number: '2', networkId: 'n1', params: {} },
    ],
  };

  it('swaps or drops an ID in a reference or children field, without repeats', () => {
    const area = { kind: 'reference', fromPath: 'area', toRecordId: 'a1' } as const;
    expect(rewriteLink(values, area, 'a9')).toEqual(['a9']);
    expect(rewriteLink(values, area, undefined)).toEqual([]);
    const source = { kind: 'reference', fromPath: 'power.source', toRecordId: 'pw1' } as const;
    expect(rewriteLink(values, source, 'pw2')).toEqual(['pw2']);
    const card = { kind: 'children', fromPath: 'cards', toRecordId: 'c1' } as const;
    expect(rewriteLink(values, card, undefined)).toEqual(['c2']);
    expect(rewriteLink({}, area, 'a9')).toEqual([]);
  });

  it("moves or clears one port row's Network", () => {
    const link = {
      kind: 'portNetwork',
      fromPath: 'ports',
      fromRowId: 'e2',
      toRecordId: 'n1',
    } as const;
    expect(rewriteLink(values, link, 'n2')).toEqual([
      values.ports[0],
      { ...values.ports[1], networkId: 'n2' },
    ]);
    expect(rewriteLink(values, link, undefined)).toEqual([
      values.ports[0],
      { ...values.ports[1], networkId: '' },
    ]);
    expect(rewriteLink(values, { ...link, toRecordId: 'n7' }, 'n2')).toEqual(values.ports);
  });

  it('unlinks only the switch port row holding the link, whatever the target', () => {
    const link = {
      kind: 'switchPort',
      fromPath: 'switchPorts',
      fromRowId: 'r1',
      toRecordId: 'd1',
      toPortId: 'e1',
    } as const;
    const [, r2, r3, junk] = values.switchPorts;
    expect(rewriteLink(values, link, 'd9')).toEqual([{ id: 'r1', number: '1' }, r2, r3, junk]);
    expect(rewriteLink(values, { ...link, toPortId: 'e2' }, undefined)).toEqual(values.switchPorts);
  });
});
