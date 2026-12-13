/**
 * The props each field of a form gets (Phase 5 B8), built the same way for a draft and a stored
 * record: the value at the field's path, the issues at that path, issues inside it for row fields,
 * and for a group, its fields' props at their own paths.
 *
 * @packageDocumentation
 */
import {
  valueAtPath,
  type FieldDefinition,
  type RecordIssue,
  type RecordValidation,
} from '../../domain/index.ts';
import type { FieldProps } from '../fields/field-props.ts';

/** What a form knows when it builds its fields' props. */
export interface FormFields {
  /** The record's values as shown (core and custom, see `recordValues`). */
  readonly values: Readonly<Record<string, unknown>>;
  readonly issues: RecordValidation;
  /** Reports a new value at `path`; `undefined` clears it. */
  readonly onChange: (path: string, value: unknown) => void;
  readonly recordId: string;
  /** Whether the record is a draft not yet saved. */
  readonly draft: boolean;
  /** The project's length unit, for sizes and clearances. */
  readonly defaultUnit: string;
  /** Called after a field wrote other records itself (a child deleted). */
  readonly onStoredChange?: () => void;
}

/** No errors and no warnings. */
export const NO_ISSUES: RecordValidation = { errors: [], warnings: [] };

/** The messages of `issues` at exactly `path`. */
function messagesAt(issues: readonly RecordIssue[], path: string): string[] {
  return issues.filter((issue) => issue.path === path).map((issue) => issue.message);
}

/** The issues of `issues` at paths inside `path`, such as `ports.0.params.ipAddress`. */
function inside(issues: readonly RecordIssue[], path: string): RecordIssue[] {
  return issues.filter((issue) => issue.path.startsWith(`${path}.`));
}

/** A builder of the props of field `field` at `path`, for `FormSections`. */
export function formFieldProps(
  form: FormFields,
): (field: FieldDefinition, path: string) => FieldProps {
  const { values, issues, onChange, recordId, draft, defaultUnit, onStoredChange } = form;
  const build = (field: FieldDefinition, path: string): FieldProps => ({
    field,
    path,
    value: valueAtPath(values, path),
    errors: messagesAt(issues.errors, path),
    warnings: messagesAt(issues.warnings, path),
    onChange: (value) => {
      onChange(path, value);
    },
    data: values,
    recordId,
    draft,
    defaultUnit,
    ...(onStoredChange === undefined ? {} : { onStoredChange }),
    ...(field.type === 'group'
      ? { nested: build }
      : {
          innerIssues: {
            errors: inside(issues.errors, path),
            warnings: inside(issues.warnings, path),
          },
        }),
  });
  return build;
}

/**
 * The messages of issues about the record as a whole (no field path), shown above the sections.
 */
export function recordMessages(issues: RecordValidation): {
  readonly errors: readonly string[];
  readonly warnings: readonly string[];
} {
  return { errors: messagesAt(issues.errors, ''), warnings: messagesAt(issues.warnings, '') };
}
