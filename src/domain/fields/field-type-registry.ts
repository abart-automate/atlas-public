/**
 * The field-type registry: for each field type, its value schema, its "complete when" rule, its
 * empty value and its export mapping. This is the one place each rule lives; validation,
 * completion and export call it rather than switching on types themselves.
 *
 * @packageDocumentation
 */
import { z } from 'zod';
import {
  VLAN_ID_LIMITS,
  type FieldDefinition,
  type FieldDefinitionOf,
  type FieldType,
  type SimpleFieldDefinition,
} from './field-definition.ts';
import type { FieldValue, SimpleValue } from './field-values.ts';

/** One cell of a flattened export row. `null` means no value. */
export type ExportCell = string | number | boolean | null;

/** Flattened export columns of one field, keyed by column name (such as `input.voltage`). */
export type ExportCells = Readonly<Record<string, ExportCell>>;

/**
 * What a value check may need to know beyond the field itself. Every member is optional: without
 * it, the check is as strict as the field alone allows.
 */
export interface ValidationContext {
  /**
   * The port parameter fields of the Network with this ID (from its protocol), or `undefined` when
   * the network is unknown. Without it, port parameters may hold any simple values.
   */
  readonly portParamsFor?: (networkId: string) => readonly SimpleFieldDefinition[] | undefined;
}

/**
 * What an export needs beyond the values: names for record IDs, so links read as names. Without
 * a member, the stored ID is shown.
 */
export interface ExportContext extends ValidationContext {
  /** The name of record `id`, or `undefined` when it is not known. */
  readonly nameOf?: (id: string) => string | undefined;
  /** The number of port `portId` of record `recordId`, or `undefined` when it is not known. */
  readonly portNumberOf?: (recordId: string, portId: string) => string | undefined;
}

/**
 * The rules for one field type. Methods (not function properties) on purpose: their parameters
 * are bivariant, so a handler for one type can be called through the registry with any field.
 */
export interface FieldTypeHandler<T extends FieldType> {
  /** Schema for a stored value of `field`. */
  valueSchema(field: FieldDefinitionOf<T>, context: ValidationContext): z.ZodType<FieldValue<T>>;
  /** Whether a valid value makes the field complete. */
  isComplete(
    value: FieldValue<T>,
    field: FieldDefinitionOf<T>,
    context: ValidationContext,
  ): boolean;
  /** Value of a new record; `undefined` means "not entered yet". */
  emptyValue(field: FieldDefinitionOf<T>): FieldValue<T> | undefined;
  /**
   * Export columns for the field at `path`, filled from `value` or `null`. The column names do
   * not depend on the value, so the same call with `undefined` gives the header.
   */
  exportCells(
    path: string,
    field: FieldDefinitionOf<T>,
    value: FieldValue<T> | undefined,
    context: ExportContext,
  ): ExportCells;
  /**
   * For a list of rows (tables, ports), one export row per item, for the list's own sheet. Item
   * columns may depend on the data (port parameters follow each network's protocol).
   */
  exportRows?(
    field: FieldDefinitionOf<T>,
    value: FieldValue<T>,
    context: ExportContext,
  ): readonly ExportCells[];
  /** Whether the field counts toward completion at all. Only `derived` does not. */
  readonly counted: boolean;
}

/** Joins a parent path and a field ID into a field path. */
export function fieldPath(parent: string, id: string): string {
  return parent === '' ? id : `${parent}.${id}`;
}

/** How many items a list-valued field needs to be complete: `minCount`, at least one. */
function needed(field: FieldDefinition): number {
  return Math.max(1, field.minCount ?? 1);
}

/** A non-blank ID string. */
const id = z.string().min(1);

/** A list of distinct IDs. */
const idList = z
  .array(id)
  .readonly()
  .refine((ids) => new Set(ids).size === ids.length, 'IDs must be unique');

/** Rows with distinct `id`s. */
function uniqueRows<R extends { readonly id: string }>(row: z.ZodType<R>) {
  return z
    .array(row)
    .readonly()
    .refine(
      (rows) => new Set(rows.map((r) => r.id)).size === rows.length,
      'Row IDs must be unique',
    );
}

const numberValue = z.strictObject({ value: z.number(), unit: z.string().exactOptional() });

const length = z.number().nonnegative();

/** Any simple value, for cells whose column is not known here (port parameters). */
const anySimpleValue: z.ZodType<SimpleValue> = z.union([z.string(), numberValue, z.boolean()]);

/** One column per item count: lists export their size; their rows go on their own sheets. */
function countCell(path: string, value: readonly unknown[] | undefined): ExportCells {
  return { [path]: value?.length ?? null };
}

/** Record `id` as the export shows it: its name when known, else the ID. */
function nameIn(context: ExportContext, id: string): string {
  return context.nameOf?.(id) ?? id;
}

/** A port parameter's cells: a number's value and unit in two columns. */
function paramCells(path: string, value: SimpleValue): ExportCells {
  if (typeof value !== 'object') return { [path]: value };
  return value.unit === undefined
    ? { [path]: value.value }
    : { [path]: value.value, [`${path}.unit`]: value.unit };
}

/** One column holding the value itself. */
function valueCell(
  path: string,
  _field: unknown,
  value: string | boolean | undefined,
): ExportCells {
  return { [path]: value ?? null };
}

/** Text and long text share every rule; only their editors differ. */
function plainText<T extends 'text' | 'longText'>(): FieldTypeHandler<T> {
  return {
    valueSchema: () => z.string(),
    isComplete: (value) => value.trim() !== '',
    emptyValue: () => '',
    exportCells: valueCell,
    counted: true,
  };
}

const number: FieldTypeHandler<'number'> = {
  // A field with a fixed unit accepts that unit or none; Zod already rejects NaN and infinities.
  valueSchema: ({ unit, min, max, integer }) =>
    numberValue
      .refine((value) => unit === undefined || value.unit === undefined || value.unit === unit, {
        error: `Unit must be ${unit ?? ''}`,
      })
      .refine((value) => integer !== true || Number.isInteger(value.value), {
        error: 'Must be a whole number',
      })
      .refine(
        (value) =>
          (min === undefined || value.value >= min) && (max === undefined || value.value <= max),
        { error: `Must be from ${String(min ?? '-∞')} to ${String(max ?? '∞')}` },
      ),
  isComplete: () => true,
  emptyValue: (field) => (field.default === undefined ? undefined : { value: field.default }),
  exportCells: (path, field, value) => ({
    [path]: value?.value ?? null,
    [`${path}.unit`]: value === undefined ? null : (value.unit ?? field.unit ?? null),
  }),
  counted: true,
};

const enumType: FieldTypeHandler<'enum'> = {
  valueSchema: (field) =>
    z.string().refine((value) => field.options.some((option) => option.value === value), {
      error: 'Not one of the options',
    }),
  isComplete: () => true,
  emptyValue: (field) => field.default,
  exportCells: valueCell,
  counted: true,
};

const boolean: FieldTypeHandler<'boolean'> = {
  valueSchema: () => z.boolean(),
  isComplete: () => true,
  emptyValue: () => undefined,
  exportCells: valueCell,
  counted: true,
};

const reference: FieldTypeHandler<'reference'> = {
  valueSchema: (field) => (field.multiple ? idList : idList.refine((ids) => ids.length <= 1)),
  isComplete: (value, field) => value.length >= needed(field),
  emptyValue: () => [],
  exportCells: (path, _field, value, context) => ({
    [path]: value === undefined ? null : value.map((id) => nameIn(context, id)).join(';'),
  }),
  counted: true,
};

const dimensions: FieldTypeHandler<'dimensions'> = {
  valueSchema: () => z.strictObject({ h: length, w: length, d: length.exactOptional() }),
  isComplete: () => true,
  emptyValue: () => undefined,
  exportCells: (path, _field, value) => ({
    [`${path}.h`]: value?.h ?? null,
    [`${path}.w`]: value?.w ?? null,
    [`${path}.d`]: value?.d ?? null,
  }),
  counted: true,
};

/** The six sides of a clearance, in export order (also the order the form shows them in). */
export const CLEARANCE_SIDES = ['top', 'bottom', 'left', 'right', 'front', 'back'] as const;

const clearance: FieldTypeHandler<'clearance'> = {
  valueSchema: () =>
    z.strictObject({
      top: length,
      bottom: length,
      left: length,
      right: length,
      front: length,
      back: length,
    }),
  isComplete: () => true,
  emptyValue: () => undefined,
  exportCells: (path, _field, value) =>
    Object.fromEntries(CLEARANCE_SIDES.map((side) => [`${path}.${side}`, value?.[side] ?? null])),
  counted: true,
};

const table: FieldTypeHandler<'table'> = {
  valueSchema: (field) =>
    uniqueRows(
      z.strictObject({
        id,
        ...Object.fromEntries(
          field.columns.map((column) => [column.id, valueSchemaOf(column).exactOptional()]),
        ),
      }) as z.ZodType<FieldValue<'table'>[number]>,
    ),
  isComplete: (value, field) => value.length >= needed(field),
  emptyValue: () => [],
  exportCells: (path, _field, value) => countCell(path, value),
  exportRows: (field, value, context) =>
    value.map(
      (row) =>
        Object.assign(
          {},
          ...field.columns.map((column) => exportField(column.id, column, row[column.id], context)),
        ) as ExportCells,
    ),
  counted: true,
};

const mediaSlot: FieldTypeHandler<'mediaSlot'> = {
  valueSchema: () => idList,
  isComplete: (value, field) => value.length >= needed(field),
  emptyValue: () => [],
  exportCells: (path, _field, value) => countCell(path, value),
  counted: true,
};

/** An object whose keys are the given fields' IDs, each optional and checked by its own rules. */
function objectOf(fields: readonly FieldDefinition[], context: ValidationContext) {
  return z.strictObject(
    Object.fromEntries(fields.map((f) => [f.id, valueSchemaOf(f, context).exactOptional()])),
  );
}

const ports: FieldTypeHandler<'ports'> = {
  // Parameters are checked against the network's protocol when the context knows it; a port whose
  // network is not chosen or not known yet may hold any simple values.
  valueSchema: (field, context) =>
    uniqueRows(
      z.strictObject({
        id,
        number: z.string(),
        networkId: z.string(),
        params: z.record(z.string(), anySimpleValue),
      }),
    )
      .refine((rows) => field.maxCount === undefined || rows.length <= field.maxCount, {
        error: 'Too many ports',
      })
      .check((payload) => {
        payload.value.forEach((port, index) => {
          const fields =
            port.networkId === '' ? undefined : context.portParamsFor?.(port.networkId);
          if (fields === undefined) return;
          const result = objectOf(fields, context).safeParse(port.params);
          for (const issue of result.error?.issues ?? []) {
            payload.issues.push({
              code: 'custom',
              message: issue.message,
              input: port.params,
              path: [index, 'params', ...issue.path],
            });
          }
        });
      }),
  /** Complete when enough ports are on a network. */
  isComplete: (value, field) =>
    value.filter((port) => port.networkId !== '').length >= needed(field),
  emptyValue: () => [],
  exportCells: (path, _field, value) => countCell(path, value),
  exportRows: (_field, value, context) =>
    value.map(
      (port) =>
        Object.assign(
          {
            number: port.number,
            network: port.networkId === '' ? null : nameIn(context, port.networkId),
          },
          ...Object.keys(port.params)
            .sort()
            .map((key) => paramCells(`params.${key}`, port.params[key] as SimpleValue)),
        ) as ExportCells,
    ),
  counted: true,
};

const switchPorts: FieldTypeHandler<'switchPorts'> = {
  valueSchema: () =>
    uniqueRows(
      z.strictObject({
        id,
        number: z.string(),
        vlanId: z.int().min(VLAN_ID_LIMITS.min).max(VLAN_ID_LIMITS.max).exactOptional(),
        link: z.strictObject({ recordId: id, portId: id }).exactOptional(),
      }),
    ).refine((rows) => {
      const links = rows.flatMap((row) =>
        row.link === undefined ? [] : [`${row.link.recordId}/${row.link.portId}`],
      );
      return new Set(links).size === links.length;
    }, 'Two switch ports link to the same port'),
  isComplete: (value, field) => value.length >= needed(field),
  emptyValue: () => [],
  exportCells: (path, _field, value) => countCell(path, value),
  exportRows: (_field, value, context) =>
    value.map((port) => ({
      number: port.number,
      vlanId: port.vlanId ?? null,
      'link.record': port.link === undefined ? null : nameIn(context, port.link.recordId),
      'link.port':
        port.link === undefined
          ? null
          : (context.portNumberOf?.(port.link.recordId, port.link.portId) ?? port.link.portId),
    })),
  counted: true,
};

const children: FieldTypeHandler<'children'> = {
  valueSchema: () => idList,
  isComplete: (value, field) => value.length >= needed(field),
  emptyValue: () => [],
  exportCells: (path, _field, value) => countCell(path, value),
  counted: true,
};

const derived: FieldTypeHandler<'derived'> = {
  valueSchema: () => z.undefined(),
  isComplete: () => false,
  emptyValue: () => undefined,
  exportCells: () => ({}),
  counted: false,
};

/**
 * The starting values of `fields` (a group's, or a whole class's): only those with a default (enum,
 * number) or nested groups that hold one. Conditional fields are left out, since they may never
 * apply; when one starts to apply, the caller fills it from its own `emptyValueOf`.
 */
export function defaultValues(fields: readonly FieldDefinition[]): Record<string, FieldValue> {
  const entries = fields.flatMap((child): [string, FieldValue][] => {
    if (child.when !== undefined) return [];
    if (child.type === 'group') {
      const nested = defaultValues(child.fields);
      return Object.keys(nested).length === 0 ? [] : [[child.id, nested]];
    }
    if (child.type !== 'enum' && child.type !== 'number') return [];
    const value = emptyValueOf(child);
    return value === undefined ? [] : [[child.id, value]];
  });
  return Object.fromEntries(entries);
}

const group: FieldTypeHandler<'group'> = {
  valueSchema: (field, context) => objectOf(field.fields, context),
  isComplete: (value, field, context) =>
    field.fields.every(
      (child) =>
        !child.required ||
        child.hidden ||
        !handlerOf(child).counted ||
        isFieldComplete(child, value[child.id], context),
    ),
  emptyValue: (field) => defaultValues(field.fields),
  exportCells: (path, field, value, context) =>
    Object.assign(
      {},
      ...field.fields.map((child) =>
        exportField(fieldPath(path, child.id), child, value?.[child.id], context),
      ),
    ) as ExportCells,
  counted: true,
};

/** Every field type's handler. The mapped type makes a missing type a compile error. */
export const FIELD_TYPE_REGISTRY: { readonly [T in FieldType]: FieldTypeHandler<T> } = {
  text: plainText(),
  longText: plainText(),
  number,
  enum: enumType,
  boolean,
  reference,
  dimensions,
  clearance,
  table,
  mediaSlot,
  ports,
  switchPorts,
  children,
  derived,
  group,
};

/** The handler for a field's type. */
export function handlerOf(field: FieldDefinition): FieldTypeHandler<FieldType> {
  // TypeScript cannot correlate `field.type` with the entry it selects, so the entry is widened
  // here, once. The registry's mapped type guarantees the entry matches the type.
  return FIELD_TYPE_REGISTRY[field.type] as unknown as FieldTypeHandler<FieldType>;
}

/** The schema for a stored value of `field`. */
export function valueSchemaOf(
  field: FieldDefinition,
  context: ValidationContext = {},
): z.ZodType<FieldValue> {
  return handlerOf(field).valueSchema(field, context);
}

/** Whether `value` is valid for `field` and makes it complete. Missing or invalid is incomplete. */
export function isFieldComplete(
  field: FieldDefinition,
  value: unknown,
  context: ValidationContext = {},
): boolean {
  const handler = handlerOf(field);
  const parsed = handler.valueSchema(field, context).safeParse(value);
  return (
    parsed.success && parsed.data !== undefined && handler.isComplete(parsed.data, field, context)
  );
}

/** The value a new record starts with for `field`. */
export function emptyValueOf(field: FieldDefinition): FieldValue | undefined {
  return handlerOf(field).emptyValue(field);
}

/**
 * Flattened export columns for `field` at `path`. A value that is missing or invalid for the field
 * exports as empty cells, so the columns never depend on the data.
 */
export function exportField(
  path: string,
  field: FieldDefinition,
  value: unknown,
  context: ExportContext = {},
): ExportCells {
  const handler = handlerOf(field);
  const parsed = handler.valueSchema(field, context).safeParse(value);
  return handler.exportCells(path, field, parsed.success ? parsed.data : undefined, context);
}

/**
 * The export rows of a list field (table, ports, switch ports), one per item, or `undefined` for
 * a field that is not a list of rows. An invalid value exports no rows.
 */
export function exportRows(
  field: FieldDefinition,
  value: unknown,
  context: ExportContext = {},
): readonly ExportCells[] | undefined {
  const handler = handlerOf(field);
  if (handler.exportRows === undefined) return undefined;
  const parsed = handler.valueSchema(field, context).safeParse(value);
  return parsed.success && parsed.data !== undefined
    ? handler.exportRows(field, parsed.data, context)
    : [];
}
