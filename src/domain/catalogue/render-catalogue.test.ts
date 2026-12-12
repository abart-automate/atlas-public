import { describe, expect, it } from 'vitest';
import { CLASSES } from '../classes/class-registry.ts';
import { PROTOCOLS } from '../protocols/protocols.ts';
import { defineClass } from '../schema/define-class.ts';
import { walkFields } from '../schema/field-tree.ts';
import { proposedValues, renderCatalogue } from './render-catalogue.ts';

const catalogue = renderCatalogue(CLASSES.all, PROTOCOLS.all);

/** The rows of a Markdown table whose first cell is `` `path` ``. */
function rowsFor(text: string, path: string): string[] {
  return text.split('\n').filter((line) => line.startsWith(`| \`${path}\` |`));
}

/** The catalogue text of one class, up to the next class heading. */
function classText(label: string): string {
  const start = catalogue.indexOf(`\n## ${label}\n`);
  const end = catalogue.indexOf('\n## ', start + 1);
  return catalogue.slice(start, end);
}

describe('the shipped catalogue', () => {
  it('lists every class with its version and shared groups, in order', () => {
    const headings = catalogue.split('\n').filter((line) => line.startsWith('## '));
    expect(headings).toEqual([
      '## Proposed values',
      ...CLASSES.all.map((c) => `## ${c.label}`),
      '## Protocols',
    ]);
    for (const definition of CLASSES.all) {
      const text = classText(definition.label);
      expect(text).toContain(`Class \`${definition.id}\`, version ${String(definition.version)}.`);
      for (const [group, version] of Object.entries(definition.groups)) {
        expect(text).toContain(`\`${group}\` v${String(version)}`);
      }
    }
  });

  it('cannot drift: every field path once, with its type, requirement, condition and details', () => {
    for (const definition of CLASSES.all) {
      const text = classText(definition.label);
      for (const section of definition.sections) {
        expect(text).toContain(`### ${section.label} (\`${section.id}\`)`);
      }
      walkFields(definition.fields, (path, field) => {
        const rows = rowsFor(text, path);
        expect(rows, `${definition.id}.${path}`).toHaveLength(1);
        const [row = ''] = rows;
        expect(row).toContain(` | ${field.type} | `);
        expect(row.includes(' | yes'), `${definition.id}.${path} required`).toBe(field.required);
        if (field.required && field.minCount !== undefined) {
          expect(row).toContain(`yes, at least ${String(field.minCount)}`);
        }
        if (field.when !== undefined) expect(row).toContain(`${field.when.path} is `);
        if (field.type === 'enum') {
          for (const option of field.options) expect(row).toContain(`${option.value} (`);
        }
        if (field.type === 'reference') expect(row).toContain(`links to \`${field.target}\``);
        if (field.proposed !== undefined) expect(row).toContain(field.proposed.slice(0, 20));
      });
    }
  });

  it('says nothing is proposed, as every value was signed off at gate G1', () => {
    expect(proposedValues(CLASSES.all, PROTOCOLS.all)).toEqual([]);
    expect(catalogue).toContain('## Proposed values\n\nNone: every value is signed off.\n');
  });

  it('lists a proposed value once, with every place it appears', () => {
    const note = (proposed: string) =>
      ({ type: 'text', label: 'Tag', required: false, hidden: false, proposed }) as const;
    const one = defineClass({
      id: 'one',
      label: 'One',
      version: 1,
      parts: [
        { id: 'tag', ...note('Free text') },
        { id: 'other', ...note('Other note') },
      ],
    });
    const two = defineClass({
      id: 'two',
      label: 'Two',
      version: 1,
      parts: [{ id: 'tag', ...note('Free text') }],
    });
    const protocol = {
      id: 'fieldbus',
      label: 'Fieldbus',
      networkFields: [{ id: 'tag', ...note('Free text') }],
      portFields: [],
    };
    expect(proposedValues([one, two], [protocol])).toEqual([
      {
        where: ['one.tag', 'two.tag', 'protocols.fieldbus.tag'],
        label: 'Tag',
        proposed: 'Free text',
      },
      { where: ['one.other'], label: 'Tag', proposed: 'Other note' },
    ]);
    const text = renderCatalogue([one, two], [protocol]);
    const list = text.slice(0, text.indexOf('\n## One\n'));
    expect(list.split('\n').filter((line) => line.startsWith('| `'))).toEqual([
      '| `one.tag`, `two.tag`, `protocols.fieldbus.tag` | Tag | Free text |',
      '| `one.other` | Tag | Other note |',
    ]);
  });

  it('lists every protocol with its network settings and port parameters', () => {
    const protocols = catalogue.slice(catalogue.indexOf('\n## Protocols\n'));
    for (const protocol of PROTOCOLS.all) {
      expect(protocols).toContain(`### ${protocol.label} (\`${protocol.id}\`)`);
      for (const field of [...protocol.networkFields, ...protocol.portFields]) {
        expect(rowsFor(protocols, field.id).length).toBeGreaterThan(0);
      }
    }
    expect(protocols).toContain('Address (unique per Network): `rack` + `group`.');
    expect(protocols).toContain(
      'Subnet: `gateway` masked by `subnetMask`; `ipAddress` should be in it.',
    );
    expect(rowsFor(protocols, 'ipAddress')[0]).toContain('format IPv4 address');
    expect(rowsFor(protocols, 'subnetMask')[0]).toContain('format subnet mask');
  });

  it('is the same every time, ending in one newline', () => {
    expect(renderCatalogue(CLASSES.all, PROTOCOLS.all)).toBe(catalogue);
    expect(catalogue).toMatch(/[^\n]\n$/);
  });
});

describe('renderCatalogue', () => {
  it('escapes table text and shows every kind of detail', () => {
    const odd = defineClass({
      id: 'odd',
      label: 'Odd',
      version: 2,
      parts: [
        {
          id: 'pipe',
          type: 'text',
          label: 'A | B',
          help: 'line one\nline two',
          required: false,
          hidden: false,
        },
        {
          id: 'rack',
          type: 'children',
          label: 'Rack',
          childClass: 'card',
          required: false,
          hidden: false,
        },
        { id: 'eth', type: 'ports', label: 'Eth', maxCount: 1, required: false, hidden: false },
        { id: 'uplinks', type: 'switchPorts', label: 'Uplinks', required: false, hidden: false },
        {
          id: 'vlan',
          type: 'number',
          label: 'VLAN',
          min: 1,
          max: 4094,
          integer: true,
          default: 1,
          required: false,
          hidden: false,
        },
        { id: 'floor', type: 'number', label: 'Floor', min: 0, required: false, hidden: false },
        {
          id: 'all',
          type: 'reference',
          label: 'All',
          target: 'odd',
          multiple: true,
          required: false,
          hidden: false,
        },
        {
          id: 'rows',
          type: 'table',
          label: 'Rows',
          columns: [
            {
              id: 'span',
              type: 'number',
              label: 'Span',
              unit: 'mA',
              required: false,
              hidden: false,
            },
            { id: 'count', type: 'number', label: 'Count', required: false, hidden: false },
          ],
          required: false,
          hidden: false,
        },
      ],
    });
    const text = renderCatalogue([odd], []);
    expect(text).toContain('Shared groups: none.');
    expect(rowsFor(text, 'pipe')[0]).toContain('A \\| B');
    expect(rowsFor(text, 'pipe')[0]).toContain('help: line one line two');
    expect(rowsFor(text, 'rack')[0]).toContain('children of class `card`');
    expect(rowsFor(text, 'eth')[0]).toContain(
      'rows: number, network, parameters from the network protocol; at most 1',
    );
    expect(rowsFor(text, 'uplinks')[0]).toContain(
      'rows: number, VLAN ID (1–4094), link to one port',
    );
    expect(rowsFor(text, 'all')[0]).toContain('links to `odd`; several allowed');
    expect(rowsFor(text, 'rows')[0]).toContain('columns: span (number, unit mA); count (number)');
    expect(rowsFor(text, 'vlan')[0]).toContain('whole number; range 1–4094; default 1');
    expect(rowsFor(text, 'floor')[0]).toContain('range 0–∞');
  });
});
