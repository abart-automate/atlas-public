/**
 * The class catalogue: a Markdown reference generated from the class definitions and the protocol
 * registry, for review (gate G1) and for anyone working on the schema. Generated, never edited, so
 * it cannot drift from the definitions.
 *
 * @packageDocumentation
 */
import {
  VLAN_ID_LIMITS,
  type FieldDefinition,
  type TextFormat,
} from '../fields/field-definition.ts';
import type { Protocol } from '../protocols/protocol-registry.ts';
import type { ClassDefinition } from '../schema/define-class.ts';
import { walkFields } from '../schema/field-tree.ts';

/** Escapes text for a Markdown table cell. */
function cell(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

function code(text: string): string {
  return `\`${text}\``;
}

/** One Markdown table, with a header row. */
function table(header: readonly string[], rows: readonly (readonly string[])[]): string {
  const line = (cells: readonly string[]) => `| ${cells.map(cell).join(' | ')} |`;
  return [line(header), line(header.map(() => '---')), ...rows.map(line)].join('\n');
}

/** How each text format reads in the catalogue. */
const TEXT_FORMATS: Readonly<Record<TextFormat, string>> = {
  ipv4: 'IPv4 address',
  subnetMask: 'subnet mask',
};

/** The type-specific details of a field, such as its options or target class. */
function details(field: FieldDefinition): string[] {
  switch (field.type) {
    case 'text':
      return field.format === undefined ? [] : [`format ${TEXT_FORMATS[field.format]}`];
    case 'number':
      return [
        ...(field.unit === undefined ? [] : [`unit ${field.unit}`]),
        ...(field.integer === true ? ['whole number'] : []),
        ...(field.min === undefined && field.max === undefined
          ? []
          : [`range ${String(field.min ?? '-∞')}–${String(field.max ?? '∞')}`]),
        ...(field.default === undefined ? [] : [`default ${String(field.default)}`]),
      ];
    case 'enum':
      return [
        `options: ${field.options.map((option) => `${option.value} (${option.label})`).join(', ')}`,
        ...(field.default === undefined ? [] : [`default ${field.default}`]),
      ];
    case 'reference':
      return [
        `links to ${code(field.target)}`,
        ...(field.multiple ? ['several allowed'] : []),
        ...(field.dependsOn === undefined ? [] : [`filtered by ${code(field.dependsOn)}`]),
      ];
    case 'table':
      return [
        `columns: ${field.columns.map((column) => `${column.id} (${[column.type, ...details(column)].join(', ')})`).join('; ')}`,
      ];
    case 'mediaSlot':
      return [`accepts ${field.accepts.join(', ')}`];
    case 'ports':
      return [
        'rows: number, network, parameters from the network protocol',
        ...(field.maxCount === undefined ? [] : [`at most ${String(field.maxCount)}`]),
      ];
    case 'switchPorts':
      return [
        `rows: number, VLAN ID (${String(VLAN_ID_LIMITS.min)}–${String(VLAN_ID_LIMITS.max)}), link to one port of another record`,
      ];
    case 'children':
      return [`children of class ${code(field.childClass)}`];
    case 'longText':
    case 'boolean':
    case 'dimensions':
    case 'clearance':
    case 'derived':
    case 'group':
      return [];
  }
}

/** One row per field in `fields`, including those inside groups. */
function fieldRows(fields: readonly FieldDefinition[], parent = ''): string[][] {
  const rows: string[][] = [];
  walkFields(
    fields,
    (path, field) => {
      const notes = [
        ...details(field),
        ...(field.fixed === true ? ['fixed once set'] : []),
        ...(field.hidden ? ['hidden'] : []),
        ...(field.help === undefined ? [] : [`help: ${field.help}`]),
      ];
      const required = field.required
        ? field.minCount === undefined
          ? 'yes'
          : `yes, at least ${String(field.minCount)}`
        : '';
      const when =
        field.when === undefined
          ? ''
          : `${field.when.path} is ${field.when.values.map(String).join(' or ')}`;
      rows.push([
        code(path),
        field.label,
        field.type,
        required,
        when,
        notes.join('; '),
        field.proposed ?? '',
      ]);
    },
    parent,
  );
  return rows;
}

const FIELD_HEADER = ['Path', 'Label', 'Type', 'Required', 'Applies when', 'Details', 'Proposed'];
const SIMPLE_HEADER = ['ID', 'Label', 'Type', 'Required', 'Details', 'Proposed'];

/** The catalogue entry of one class: its groups, then each form section's fields. */
function renderClass(definition: ClassDefinition): string {
  const groups = Object.entries(definition.groups)
    .map(([id, version]) => `${code(id)} v${String(version)}`)
    .join(', ');
  const byId = new Map(definition.fields.map((field) => [field.id, field]));
  const sections = definition.sections.map((section) => {
    const fields = section.fieldIds.flatMap((id) => byId.get(id) ?? []);
    return [
      `### ${section.label} (${code(section.id)})`,
      table(FIELD_HEADER, fieldRows(fields)),
    ].join('\n\n');
  });
  return [
    `## ${definition.label}`,
    `Class ${code(definition.id)}, version ${String(definition.version)}. ` +
      `Shared groups: ${groups === '' ? 'none' : groups}.`,
    ...sections,
  ].join('\n\n');
}

/** The catalogue entry of one protocol: its network settings and port parameters. */
function renderProtocol(protocol: Protocol): string {
  const rows = (fields: readonly FieldDefinition[]) =>
    fieldRows(fields).map(
      ([path = '', label = '', type = '', required = '', , notes = '', proposed = '']) => [
        path,
        label,
        type,
        required,
        notes,
        proposed,
      ],
    );
  return [
    `### ${protocol.label} (${code(protocol.id)})`,
    ...(protocol.covers === undefined ? [] : [`Covers ${protocol.covers}.`]),
    '**Network settings**',
    table(SIMPLE_HEADER, rows(protocol.networkFields)),
    '**Port parameters**',
    table(SIMPLE_HEADER, rows(protocol.portFields)),
    ...(protocol.addressFields === undefined
      ? []
      : [`Address (unique per Network): ${protocol.addressFields.map(code).join(' + ')}.`]),
    ...(protocol.subnet === undefined
      ? []
      : [
          `Subnet: ${code(protocol.subnet.gateway)} masked by ${code(protocol.subnet.mask)}; ` +
            `${code(protocol.subnet.address)} should be in it.`,
        ]),
  ].join('\n\n');
}

/** One proposed value: what about it is proposed, and every place it appears. */
export interface ProposedValue {
  /** Each `classId.fieldPath` or `protocols.protocolId.fieldId` it appears at, in order. */
  readonly where: readonly string[];
  readonly label: string;
  readonly proposed: string;
}

/**
 * Every value marked proposed, in catalogue order: the list the product owner signs off.
 * The same proposal in several places (a shared field, a protocol's settings shown in the Network
 * class) is one entry listing every place, so each is decided once.
 */
export function proposedValues(
  classes: readonly ClassDefinition[],
  protocols: readonly Protocol[],
): ProposedValue[] {
  const found = new Map<string, { where: string[]; label: string; proposed: string }>();
  const collect = (prefix: string, fields: readonly FieldDefinition[]) => {
    walkFields(fields, (path, field) => {
      if (field.proposed === undefined) return;
      const key = JSON.stringify([field.label, field.proposed]);
      const entry = found.get(key) ?? { where: [], label: field.label, proposed: field.proposed };
      entry.where.push(`${prefix}.${path}`);
      found.set(key, entry);
    });
  };
  for (const definition of classes) collect(definition.id, definition.fields);
  for (const protocol of protocols) {
    collect(`protocols.${protocol.id}`, [...protocol.networkFields, ...protocol.portFields]);
  }
  return [...found.values()];
}

/**
 * The whole catalogue as Markdown: the proposed values awaiting sign-off, every class in order (groups, sections, field paths, types,
 * options, required defaults, media minimums, conditions, proposed values), then every protocol.
 * The output depends only on its inputs, so regenerating unchanged definitions changes nothing.
 */
export function renderCatalogue(
  classes: readonly ClassDefinition[],
  protocols: readonly Protocol[],
): string {
  const proposed = proposedValues(classes, protocols);
  return [
    '# Class catalogue',
    'Generated by `npm run catalogue` from the class definitions and the protocol registry. ' +
      'Do not edit: change the definitions and regenerate.',
    'Required is the default; users can change it in Settings. "At least n" on a media slot is ' +
      "its minimum. Proposed values await the product owner's sign-off.",
    '## Proposed values',
    proposed.length === 0
      ? 'None: every value is signed off.'
      : 'Every value marked proposed, for sign-off. Each is also shown with its field below.\n\n' +
        table(
          ['Where', 'Label', 'Proposed'],
          proposed.map(({ where, label, proposed: note }) => [
            where.map(code).join(', '),
            label,
            note,
          ]),
        ),
    ...classes.map(renderClass),
    '## Protocols',
    ...protocols.map(renderProtocol),
  ]
    .join('\n\n')
    .concat('\n');
}
