/**
 * The `table` renderer (Phase 5 B4): user tables, wiring, parameters and VLANs. Each row is listed
 * by its cells and edited in a sheet, one simple field per column, through the same registry as
 * any other field.
 *
 * @packageDocumentation
 */
import { fieldPath, withValueAt, type TableField, type TableRow } from '../../domain/index.ts';
import { hasIssuesUnder, issuesAt, type FieldProps } from './field-props.ts';
import { FieldView } from './field-view.tsx';
import { RowList, type Row, type RowSummary } from './row-list.tsx';
import { valueText } from './value-text.ts';

/**
 * The rows of a row list's value: the items that are objects with a string ID. Their cells are
 * the validator's business; the renderers read each one defensively.
 */
export function rowsOf(value: unknown): readonly Row[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (row): row is Row =>
      typeof row === 'object' && row !== null && typeof (row as { id?: unknown }).id === 'string',
  );
}

/** A table row's summary: its first filled cell, then the others. */
export function tableRowSummary(field: TableField, row: TableRow): RowSummary {
  const cells = field.columns
    .map((column) => valueText(row[column.id], column))
    .filter((text) => text !== '');
  const [title = '(empty row)', ...rest] = cells;
  return { title, detail: rest.join(' · ') };
}

/** A table whose rows each have a stable ID. */
export function TableFieldView({
  field,
  path,
  value,
  errors,
  warnings,
  onChange,
  readOnly,
  defaultUnit,
  innerIssues,
}: FieldProps<TableField>) {
  return (
    <RowList<TableRow>
      field={field}
      rows={rowsOf(value) as readonly TableRow[]}
      errors={errors}
      warnings={warnings}
      readOnly={readOnly ?? false}
      canAdd
      newRow={(id) => ({ id })}
      summary={(row) => tableRowSummary(field, row)}
      rowHasIssues={(index) => hasIssuesUnder(innerIssues, fieldPath(path, String(index)))}
      onRowsChange={onChange}
      editor={(row, index, update) =>
        field.columns.map((column) => {
          const cellPath = fieldPath(fieldPath(path, String(index)), column.id);
          return (
            <FieldView
              key={column.id}
              field={column}
              path={cellPath}
              value={row[column.id]}
              {...issuesAt(innerIssues, cellPath)}
              onChange={(cell) => {
                update((latest) => withValueAt(latest, column.id, cell) as TableRow);
              }}
              {...(readOnly === undefined ? {} : { readOnly })}
              {...(defaultUnit === undefined ? {} : { defaultUnit })}
            />
          );
        })
      }
    />
  );
}
