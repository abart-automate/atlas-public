import { describe, expect, it } from 'vitest';
import { defineClass } from '../schema/define-class.ts';
import { linkKey, recordLinks } from './record-links.ts';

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
  it('reads every reference, child and linked switch port, once each', () => {
    const links = recordLinks(rack, {
      area: ['a1'],
      cards: ['c1', 'c2', 'c1'],
      power: { source: ['pw1'] },
      switchPorts: [
        { id: 'r1', number: '1', link: { recordId: 'd1', portId: 'e1' } },
        { id: 'r2', number: '2' },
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
      { kind: 'reference', fromPath: 'power.source', toRecordId: 'pw1' },
    ]);
    expect(links.map(linkKey)).toEqual([
      'area||a1|',
      'cards||c1|',
      'cards||c2|',
      'switchPorts|r1|d1|e1',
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
