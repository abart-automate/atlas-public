/**
 * A simple value as short text for a row's summary line: a table row's cells, a port's
 * parameters. One rule per simple type, so every row list reads values the same way.
 *
 * @packageDocumentation
 */
import type { SimpleFieldDefinition } from '../../domain/index.ts';

/**
 * `value` as text: a number with its unit, a pick's label, Yes or No, or the text itself. Without
 * `field`, a pick shows its stored value. Blank or unreadable values give `''`.
 */
export function valueText(value: unknown, field?: SimpleFieldDefinition): string {
  if (typeof value === 'string') {
    const label =
      field?.type === 'enum' ? field.options.find((o) => o.value === value)?.label : undefined;
    return (label ?? value).trim();
  }
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'object' && value !== null && 'value' in value) {
    const number: unknown = value.value;
    if (typeof number !== 'number') return '';
    const unit = 'unit' in value && typeof value.unit === 'string' ? value.unit : undefined;
    const shownUnit = unit ?? (field?.type === 'number' ? field.unit : undefined);
    return shownUnit === undefined ? String(number) : `${String(number)} ${shownUnit}`;
  }
  return '';
}
