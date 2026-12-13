/**
 * What every field renderer is given (Phase 5 B1). A renderer shows one field and reports a new
 * value; whether that value is committed at once (an existing record) or kept in a draft (a new
 * record) is the form's business, never the renderer's.
 *
 * @packageDocumentation
 */
import type { FieldDefinition, RecordIssue } from '../../domain/index.ts';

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
  /** The ID of the record being edited (a draft's too), for pickers that must leave it out. */
  readonly recordId?: string;
  /** Whether the record is a draft not yet saved, so nothing can be stored under it yet. */
  readonly draft?: boolean;
  /**
   * For a renderer that writes other records itself (deleting a child): called after it did, so
   * the form reloads the record, whose value changed with it.
   */
  readonly onStoredChange?: () => void;
  /** What a derived field shows (worked out by the form). */
  readonly derived?: string;
  /**
   * Starting text for an empty text field, such as an Ethernet port's IP prefix (`192.168.1.`).
   * It is never stored by itself: text that is only the prefill clears the field (DECISIONS › IP
   * prefill).
   */
  readonly prefill?: string;
  /**
   * For a group: the props of its field `field` at `path` (such as `nameplate.voltage`), built by
   * the form the same way as for a top-level field, so each nested change is one change at its own
   * path (the repository edits fields, never whole groups). Without it, a group shows its fields
   * from its own value and reports each change as a new group value, with no issues per field.
   */
  readonly nested?: (field: FieldDefinition, path: string) => FieldProps;
  /**
   * For a field that holds rows (a table, ports): the issues at paths inside it, such as
   * `ports.0.params.ipAddress`, shown under the row's cells. `errors` and `warnings` above stay
   * the issues of the field itself.
   */
  readonly innerIssues?: InnerIssues;
  /**
   * For a group that is a whole form section (a nested group, Custom fields): its heading is left
   * out, since the section's header already names it.
   */
  readonly bare?: boolean;
}

/** Issues at paths inside a field, from the record's validation. */
export interface InnerIssues {
  readonly errors: readonly RecordIssue[];
  readonly warnings: readonly RecordIssue[];
}

/** The messages of `inner` at exactly `path`, split as a renderer shows them. */
export function issuesAt(
  inner: InnerIssues | undefined,
  path: string,
): { readonly errors: readonly string[]; readonly warnings: readonly string[] } {
  const at = (issues: readonly RecordIssue[] = []) =>
    issues.filter((issue) => issue.path === path).map((issue) => issue.message);
  return { errors: at(inner?.errors), warnings: at(inner?.warnings) };
}

/** Whether `inner` has any issue at `path` or inside it. */
export function hasIssuesUnder(inner: InnerIssues | undefined, path: string): boolean {
  const under = (issue: RecordIssue) => issue.path === path || issue.path.startsWith(`${path}.`);
  return [...(inner?.errors ?? []), ...(inner?.warnings ?? [])].some(under);
}
