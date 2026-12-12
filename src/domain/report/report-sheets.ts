/**
 * The XLSX report as plain sheets of cells (DECISIONS › XLSX layout): one sheet per class, and each
 * list of rows (ports, wiring, parameters, custom tables) on a sheet of its own. Every cell comes
 * from the field types' export mappings, so no class is named here. Report only: never imported.
 *
 * @packageDocumentation
 */
import type { FieldDefinition } from '../fields/field-definition.ts';
import {
  exportField,
  exportRows,
  type ExportCell,
  type ExportCells,
  type ExportContext,
} from '../fields/field-type-registry.ts';
import { recordKeys } from '../groups/record-keys.ts';
import type { RecordEnvelope } from '../record-envelope.ts';
import type { ClassDefinition } from '../schema/define-class.ts';
import { valueAtPath } from '../schema/conditions.ts';
import { walkFields } from '../schema/field-tree.ts';
import { recordValues } from '../schema/user-attributes.ts';

/** One sheet: a header row of column names, then one row of cells per item. */
export interface ReportSheet {
  readonly name: string;
  readonly columns: readonly string[];
  readonly rows: readonly (readonly ExportCell[])[];
}

/** The longest sheet name XLSX allows. */
export const SHEET_NAME_LIMIT = 31;

/** Columns before a class sheet's fields, and after them. */
const RECORD_COLUMNS = ['id'] as const;
const ENVELOPE_COLUMNS = ['createdAt', 'createdBy', 'updatedAt', 'updatedBy'] as const;

/** The columns before a list sheet's item columns: which record the item belongs to. */
interface Owner extends ExportCells {
  readonly class: string;
  readonly recordId: string;
  readonly record: string;
  /** The list's field path, which tells apart lists of one label (a Power's input and output wiring). */
  readonly field: string;
}

/** `fields` without the hidden ones, at any depth. */
function shownFields(fields: readonly FieldDefinition[]): FieldDefinition[] {
  return fields
    .filter((field) => !field.hidden)
    .map((field) =>
      field.type === 'group' ? { ...field, fields: shownFields(field.fields) } : field,
    );
}

/** A sheet name XLSX accepts: no `[]:*?/\`, at most 31 characters, unlike every name in `taken`. */
function sheetName(wanted: string, taken: Set<string>): string {
  const clean = wanted.replace(/[[\]:*?/\\]/g, ' ').trim() || 'Sheet';
  let name = clean.slice(0, SHEET_NAME_LIMIT);
  for (let n = 2; taken.has(name.toLowerCase()); n++) {
    const suffix = ` ${String(n)}`;
    name = clean.slice(0, SHEET_NAME_LIMIT - suffix.length).trimEnd() + suffix;
  }
  taken.add(name.toLowerCase());
  return name;
}

/** Rows of cells keyed by column, with the columns in the order first seen. */
class Table {
  readonly columns: string[] = [];
  readonly #seen = new Set<string>();
  readonly #rows: ExportCells[] = [];

  add(row: ExportCells): void {
    for (const column of Object.keys(row)) {
      if (this.#seen.has(column)) continue;
      this.#seen.add(column);
      this.columns.push(column);
    }
    this.#rows.push(row);
  }

  rows(): ExportCell[][] {
    return this.#rows.map((row) => this.columns.map((column) => row[column] ?? null));
  }
}

/** Names of records and numbers of ports, so links read as names. */
function exportContext(
  records: readonly RecordEnvelope[],
  definitionOf: (classId: string) => ClassDefinition | undefined,
): ExportContext {
  const names = new Map<string, string>();
  const ports = new Map<string, string>();
  for (const record of records) {
    const values = recordValues(record);
    const name = recordKeys(values).name;
    if (name !== '') names.set(record.id, name);
    walkFields(definitionOf(record.classId)?.fields ?? [], (path, field) => {
      if (field.type !== 'ports' && field.type !== 'switchPorts') return;
      const list = valueAtPath(values, path);
      if (!Array.isArray(list)) return;
      for (const port of list as unknown[]) {
        if (typeof port !== 'object' || port === null) continue;
        const { id, number } = port as { id?: unknown; number?: unknown };
        if (typeof id === 'string' && typeof number === 'string') {
          ports.set(`${record.id}/${id}`, number);
        }
      }
    });
  }
  return {
    nameOf: (id) => names.get(id),
    portNumberOf: (recordId, portId) => ports.get(`${recordId}/${portId}`),
  };
}

/**
 * The report of `records`: a sheet per class in `classes` order (its columns from the class's
 * fields, so they do not depend on the data; a class without live records gets no sheet), then a
 * sheet per list label (Wiring, Ports, …), items of every class together. Tombstoned records and hidden fields
 * are left out; links show the linked record's name.
 *
 * @param classes - effective definitions (custom fields included), in sheet order
 * @param records - every record of the export; links to deleted ones still show their names
 * @param reserved - sheet names the caller uses itself, which no sheet here takes
 */
export function reportSheets(
  classes: readonly ClassDefinition[],
  records: readonly RecordEnvelope[],
  reserved: readonly string[] = [],
): ReportSheet[] {
  const byId = new Map(classes.map((definition) => [definition.id, definition]));
  const context = exportContext(records, (classId) => byId.get(classId));
  const taken = new Set(reserved.map((name) => name.toLowerCase()));
  const sheets: ReportSheet[] = [];
  const lists = new Map<string, Table>();
  const live = records.filter((record) => !record.deleted);

  for (const definition of classes) {
    const mine = live.filter((record) => record.classId === definition.id);
    if (mine.length === 0) continue;
    const fields = shownFields(definition.fields);
    const header = Object.assign(
      {},
      ...fields.map((field) => exportField(field.id, field, undefined)),
    ) as ExportCells;
    const columns = [...RECORD_COLUMNS, ...Object.keys(header), ...ENVELOPE_COLUMNS];
    const rows = mine.map((record) => {
      const values = recordValues(record);
      const cells = Object.assign(
        { id: record.id },
        ...fields.map((field) => exportField(field.id, field, values[field.id], context)),
        Object.fromEntries(ENVELOPE_COLUMNS.map((column) => [column, record[column]])),
      ) as ExportCells;
      walkFields(fields, (path, field) => {
        const items = exportRows(field, valueAtPath(values, path), context);
        if (items === undefined || items.length === 0) return;
        const list = lists.get(field.label) ?? new Table();
        lists.set(field.label, list);
        const owner: Owner = {
          class: definition.label,
          recordId: record.id,
          record: context.nameOf?.(record.id) ?? '',
          field: path,
        };
        for (const item of items) list.add({ ...owner, ...item });
      });
      return columns.map((column) => cells[column] ?? null);
    });
    sheets.push({ name: sheetName(definition.label, taken), columns, rows });
  }

  // Every item is added with its owner's columns first, so they lead each list sheet.
  for (const [label, table] of lists) {
    sheets.push({ name: sheetName(label, taken), columns: table.columns, rows: table.rows() });
  }
  return sheets;
}
