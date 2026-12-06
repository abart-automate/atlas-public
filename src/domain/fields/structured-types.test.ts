import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { definitionProblems, MAX_GROUP_DEPTH } from './check-definition.ts';
import type {
  ChildrenField,
  DerivedField,
  FieldDefinition,
  GroupField,
  PortsField,
  SimpleFieldDefinition,
  SwitchPortsField,
  TextField,
} from './field-definition.ts';
import {
  emptyValueOf,
  exportField,
  isFieldComplete,
  valueSchemaOf,
  type ValidationContext,
} from './field-type-registry.ts';

const base = { label: 'F', required: true, hidden: false } as const;
const ports: PortsField = { ...base, id: 'ports', type: 'ports' };
const cards: ChildrenField = { ...base, id: 'cards', type: 'children', childClass: 'card' };
const switchLink: DerivedField = { ...base, id: 'switchLink', type: 'derived' };
const text = (id: string, required = true): TextField => ({ ...base, id, type: 'text', required });

/** Ethernet's port fields, as the protocol registry will give them. */
const ethernetPort: readonly SimpleFieldDefinition[] = [
  text('ipAddress'),
  { ...base, id: 'slot', type: 'number', required: false },
];
const context: ValidationContext = {
  portParamsFor: (networkId) => (networkId === 'eth' ? ethernetPort : undefined),
};

const port = (params: Record<string, unknown>, networkId = 'eth') => ({
  id: 'p1',
  number: '1',
  networkId,
  params,
});

/** Whether parsing succeeds. */
const valid = (field: FieldDefinition, value: unknown, ctx: ValidationContext = {}) =>
  valueSchemaOf(field, ctx).safeParse(value).success;

describe('ports', () => {
  it("checks parameters against the network's protocol", () => {
    expect(valid(ports, [port({ ipAddress: '10.0.0.5', slot: { value: 2 } })], context)).toBe(true);
    expect(valid(ports, [port({ ipAddress: { value: 5 } })], context)).toBe(false);
    expect(valid(ports, [port({ baud: '9600' })], context)).toBe(false);
  });

  it('reports where a bad parameter is', () => {
    const result = valueSchemaOf(ports, context).safeParse([port({ ipAddress: { value: 5 } })]);
    expect(result.error?.issues.map((issue) => issue.path)).toEqual([[0, 'params', 'ipAddress']]);
  });

  it('accepts any simple parameters when the network is not chosen or not known', () => {
    expect(valid(ports, [port({ baud: '9600' }, '')], context)).toBe(true);
    expect(valid(ports, [port({ baud: '9600' }, 'dhplus')], context)).toBe(true);
    expect(valid(ports, [port({ ipAddress: { value: 5 } })])).toBe(true);
    expect(valid(ports, [port({ nested: { a: 1 } })])).toBe(false);
  });

  it('rejects malformed rows and repeated port IDs', () => {
    expect(valid(ports, [{ id: 'p1', number: 1, networkId: '', params: {} }])).toBe(false);
    expect(valid(ports, [port({}), port({})])).toBe(false);
  });

  it('is complete when enough ports are on a network', () => {
    expect(emptyValueOf(ports)).toEqual([]);
    expect(isFieldComplete(ports, [port({}, '')])).toBe(false);
    expect(isFieldComplete(ports, [port({})])).toBe(true);
    expect(isFieldComplete(ports, [port({ ipAddress: { value: 5 } })], context)).toBe(false);
    expect(exportField('ports', ports, [port({})])).toEqual({ ports: 1 });
  });
});

describe('ports maximum', () => {
  it('limits how many ports a field holds', () => {
    const management: PortsField = { ...ports, id: 'managementPort', maxCount: 1 };
    expect(valid(management, [port({})])).toBe(true);
    expect(valid(management, [port({}), { ...port({}), id: 'p2' }])).toBe(false);
  });
});

describe('switchPorts', () => {
  const switchPorts: SwitchPortsField = { ...base, id: 'switchPorts', type: 'switchPorts' };
  const link = (recordId: string, portId: string) => ({ recordId, portId });

  it('holds ports with an optional VLAN and an optional link', () => {
    expect(valid(switchPorts, [{ id: 's1', number: 'Gi1/0/1' }])).toBe(true);
    expect(
      valid(switchPorts, [{ id: 's1', number: '1', vlanId: 10, link: link('d1', 'p1') }]),
    ).toBe(true);
    expect(emptyValueOf(switchPorts)).toEqual([]);
  });

  it.each([
    ['VLAN 0', [{ id: 's1', number: '1', vlanId: 0 }]],
    ['VLAN 4095', [{ id: 's1', number: '1', vlanId: 4095 }]],
    ['a fractional VLAN', [{ id: 's1', number: '1', vlanId: 1.5 }]],
    ['a half link', [{ id: 's1', number: '1', link: { recordId: 'd1' } }]],
    [
      'two ports linked to one port',
      [
        { id: 's1', number: '1', link: link('d1', 'p1') },
        { id: 's2', number: '2', link: link('d1', 'p1') },
      ],
    ],
    [
      'repeated port IDs',
      [
        { id: 's1', number: '1' },
        { id: 's1', number: '2' },
      ],
    ],
  ])('rejects %s', (_name, value) => {
    expect(valid(switchPorts, value)).toBe(false);
  });

  it('is complete with one port and exports its count', () => {
    expect(isFieldComplete(switchPorts, [])).toBe(false);
    expect(isFieldComplete(switchPorts, [{ id: 's1', number: '1' }])).toBe(true);
    expect(exportField('switchPorts', switchPorts, [{ id: 's1', number: '1' }])).toEqual({
      switchPorts: 1,
    });
  });
});

describe('children', () => {
  it('holds distinct child IDs and is complete with one', () => {
    expect(emptyValueOf(cards)).toEqual([]);
    expect(valid(cards, ['c1', 'c1'])).toBe(false);
    expect(isFieldComplete(cards, [])).toBe(false);
    expect(isFieldComplete(cards, ['c1'])).toBe(true);
  });

  it('exports its count', () => {
    fc.assert(
      fc.property(fc.uniqueArray(fc.uuid({ version: 7 }), { maxLength: 12 }), (ids) => {
        expect(exportField('cards', cards, ids)).toEqual({ cards: ids.length });
      }),
    );
  });
});

describe('derived', () => {
  it('is never stored, counted or exported', () => {
    expect(valid(switchLink, undefined)).toBe(true);
    expect(valid(switchLink, { recordId: 'r1' })).toBe(false);
    expect(isFieldComplete(switchLink, undefined)).toBe(false);
    expect(exportField('switchLink', switchLink, undefined)).toEqual({});
  });
});

describe('group', () => {
  const rating: GroupField = {
    ...base,
    id: 'input',
    type: 'group',
    fields: [text('voltage'), text('phase', false), switchLink, { ...ports, required: true }],
  };

  it('is complete when its own required fields are', () => {
    const complete = { voltage: '480', ports: [port({})] };
    expect(isFieldComplete(rating, complete)).toBe(true);
    expect(isFieldComplete(rating, { ...complete, voltage: '' })).toBe(false);
    expect(isFieldComplete(rating, { voltage: '480' })).toBe(false);
    expect(isFieldComplete(rating, { ...complete, phase: '' })).toBe(true);
  });

  it('ignores hidden fields, which the user cannot fill', () => {
    const withHidden = { ...rating, fields: [...rating.fields, { ...text('tag'), hidden: true }] };
    expect(isFieldComplete(withHidden, { voltage: '480', ports: [port({})] })).toBe(true);
  });

  it('passes the context to the fields inside it', () => {
    const complete = { voltage: '480', ports: [port({ ipAddress: { value: 5 } })] };
    expect(isFieldComplete(rating, complete)).toBe(true);
    expect(isFieldComplete(rating, complete, context)).toBe(false);
  });

  it('starts with the defaults of its fields, nested groups included, leaving out conditional ones', () => {
    const vlan = { ...base, id: 'vlanId', type: 'number', default: 1 } as const;
    const units = {
      ...base,
      id: 'units',
      type: 'enum',
      options: [{ value: 'in', label: 'Inches' }],
      default: 'in',
    } as const;
    const ethernet: GroupField = {
      ...base,
      id: 'ethernet',
      type: 'group',
      fields: [vlan, text('mask')],
    };
    const config: GroupField = {
      ...base,
      id: 'config',
      type: 'group',
      fields: [
        units,
        { ...ethernet, id: 'always' },
        { ...ethernet, when: { path: 'protocol', values: ['ethernet'] } },
        { ...ethernet, id: 'none', fields: [text('x')] },
      ],
    };
    expect(emptyValueOf(rating)).toEqual({});
    expect(emptyValueOf(ethernet)).toEqual({ vlanId: { value: 1 } });
    expect(emptyValueOf(config)).toEqual({ units: 'in', always: { vlanId: { value: 1 } } });
  });

  it('exports its fields under its own prefix', () => {
    expect(exportField('input', rating, { voltage: '480' })).toEqual({
      'input.voltage': '480',
      'input.phase': null,
      'input.ports': null,
    });
  });
});

describe('definitionProblems', () => {
  const group = (id: string, ...fields: FieldDefinition[]): GroupField => ({
    ...base,
    id,
    type: 'group',
    fields,
  });

  it('accepts sound definitions', () => {
    expect(definitionProblems(group('nameplate', group('rating', text('voltage'))))).toEqual([]);
  });

  it(`rejects groups nested more than ${String(MAX_GROUP_DEPTH)} levels`, () => {
    expect(definitionProblems(group('a', group('b', group('c', text('x')))))).toEqual([
      'a.b.c: groups nest at most 2 levels',
    ]);
  });

  it.each<[string, FieldDefinition, string]>([
    ['bad ID', text('Voltage'), 'Voltage: field ID must be camelCase'],
    [
      'port maximum below the minimum',
      { ...ports, minCount: 2, maxCount: 1 },
      'ports: maxCount must be a whole number, at least minCount and 1',
    ],
    [
      'bad minCount',
      { ...text('x'), minCount: 1.5 },
      'x: minCount must be a whole number, 0 or more',
    ],
    [
      'default that is not an option',
      { ...base, id: 'e', type: 'enum', options: [{ value: 'a', label: 'A' }], default: 'b' },
      'e: default "b" is not an option',
    ],
    [
      'empty enum',
      { ...base, id: 'e', type: 'enum', options: [] },
      'e: an enum needs at least one option',
    ],
    [
      'repeated option',
      {
        ...base,
        id: 'e',
        type: 'enum',
        options: [
          { value: 'a', label: 'A' },
          { value: 'a', label: 'B' },
        ],
      },
      'e: duplicate option "a"',
    ],
    [
      'reference without target',
      { ...base, id: 'r', type: 'reference', target: '', multiple: false },
      'r: a reference needs a target class',
    ],
    ['children without class', { ...cards, childClass: '' }, 'cards: children need a child class'],
    [
      'slot accepting nothing',
      { ...base, id: 'm', type: 'mediaSlot', accepts: [] },
      'm: a media slot must accept at least one kind',
    ],
    [
      'repeated media kind',
      { ...base, id: 'm', type: 'mediaSlot', accepts: ['image', 'image'] },
      'm: duplicate media kind "image"',
    ],
    [
      'table without columns',
      { ...base, id: 't', type: 'table', columns: [] },
      't: a table needs at least one column',
    ],
    [
      'table with an id column',
      { ...base, id: 't', type: 'table', columns: [text('id')] },
      't: "id" is reserved for the row ID',
    ],
    [
      'table with a bad column',
      { ...base, id: 't', type: 'table', columns: [text('ok'), text('Bad')] },
      't.Bad: field ID must be camelCase',
    ],
    ['empty group', group('g'), 'g: a group needs at least one field'],
    [
      'number with an infinite default',
      { ...base, id: 'n', type: 'number', default: Number.POSITIVE_INFINITY },
      "n: the number default is outside the field's limits",
    ],
    [
      'number with a default below its minimum',
      { ...base, id: 'n', type: 'number', min: 1, default: 0 },
      "n: the number default is outside the field's limits",
    ],
    [
      'number with a fractional default on a whole-number field',
      { ...base, id: 'n', type: 'number', integer: true, max: 9, default: 1.5 },
      "n: the number default is outside the field's limits",
    ],
    [
      'number whose minimum is above its maximum',
      { ...base, id: 'n', type: 'number', min: 5, max: 1 },
      'n: min is above max',
    ],
    ['repeated group field', group('g', text('x'), text('x')), 'g: duplicate field "x"'],
  ])('reports a %s', (_name, definition, problem) => {
    expect(definitionProblems(definition)).toEqual([problem]);
  });
});
