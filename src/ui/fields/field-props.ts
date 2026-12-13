/**
 * What every field renderer is given (Phase 5 B1). A renderer shows one field and reports a new
 * value; whether that value is committed at once (an existing record) or kept in a draft (a new
 * record) is the form's business, never the renderer's.
 *
 * @packageDocumentation
 */
import type { FieldDefinition } from '../../domain/index.ts';

/** Props of a renderer for fields of type `F`. */
export interface FieldProps<F extends FieldDefinition = FieldDefinition> {
  readonly field: F;
  /** The field's path in the record, such as `nameplate.voltage`. */
  readonly path: string;
  /** The stored value, or `undefined` when the field is empty. */
  readonly value: unknown;
  readonly errors: readonly string[];
  readonly warnings: readonly string[];
  /**
   * Reports a new value; `undefined` clears the field. Text fields call it when the field loses
   * focus or after a pause in typing (DECISIONS › Phase 5 planning); pickers and toggles at once.
   */
  readonly onChange: (value: unknown) => void;
  /** Shown but not editable (a fixed field that holds a value). */
  readonly readOnly?: boolean;
  /** The unit of a number field that has none of its own (the project's length unit). */
  readonly defaultUnit?: string;
  /** The record's values so far, for a field that depends on others (a reference's filter). */
  readonly data?: Readonly<Record<string, unknown>>;
  /** What a derived field shows (worked out by the form). */
  readonly derived?: string;
}
