/**
 * The class catalogue: a Markdown reference generated from the class definitions and the protocol
 * registry, for review (gate G1) and for anyone working on the schema. Generated, never edited, so
 * it cannot drift from the definitions.
 *
 * @packageDocumentation
 */
import type { FieldDefinition } from '../fields/field-definition.ts';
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

/** The type-specific details of a field, such as its options or target class. */
function details(field: FieldDefinition): string[] {
  switch (field.type) {
    case 'number':
      return field.unit === undefined ? [] : [`unit ${field.unit}`];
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
        `columns: ${field.columns.map((column) => `${column.id} (${column.type}${column.type === 'number' && column.unit !== undefined ? `, ${column.unit}` : ''})`).join(', ')}`,
      ];
    case 'mediaSlot':
      return [`accepts ${field.accepts.join(', ')}`];
    case 'ports':
      return field.maxCount === undefined ? [] : [`at most ${String(field.maxCount)}`];
    case 'children':
      return [`children of class ${code(field.childClass)}`];
    case 'text':
    case 'longText':
    case 'boolean':
    case 'dimensions':
    case 'clearance':
    case 'switchPorts':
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
  ].join('\n\n');
}

/**
 * The whole catalogue as Markdown: every class in order (groups, sections, field paths, types,
 * options, required defaults, media minimums, conditions, proposed values), then every protocol.
 * The output depends only on its inputs, so regenerating unchanged definitions changes nothing.
 */
export function renderCatalogue(
  classes: readonly ClassDefinition[],
  protocols: readonly Protocol[],
): string {
  return [
    '# Class catalogue',
    'Generated by `npm run catalogue` from the class definitions and the protocol registry. ' +
      'Do not edit: change the definitions and regenerate.',
    'Required is the default; users can change it in Settings. "At least n" on a media slot is ' +
      'its minimum. Proposed values await sign-off at gate G1.',
    ...classes.map(renderClass),
    '## Protocols',
    ...protocols.map(renderProtocol),
  ]
    .join('\n\n')
    .concat('\n');
}
