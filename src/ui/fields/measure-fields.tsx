/**
 * Renderers for `dimensions` (height × width, optional depth) and `clearance` (six sides) (Phase 5
 * B3): one input per axis, in the project's length unit. Both are one shared component over a list
 * of axes, so the rules for typing, committing and partial entry live in one place.
 *
 * A stored value must hold every axis the type requires (DATA_MODEL › Field types), so a partial
 * entry stays on screen, with a note, until it is complete; clearing every axis clears the field.
 *
 * @packageDocumentation
 */
import { IonInput, IonItem, IonLabel } from '@ionic/react';
import { useState } from 'react';
import { CLEARANCE_SIDES, type ClearanceField, type DimensionsField } from '../../domain/index.ts';
import type { FieldProps } from './field-props.ts';
import { FieldIssues, labelOf, parseNumber } from './simple-fields.tsx';
import { useTypedText } from './use-typed-text.ts';

/** One axis of a measure: its key in the stored value, its label, and whether it may be left out. */
export interface MeasureAxis {
  readonly key: string;
  readonly label: string;
  readonly optional?: boolean;
}

/** The axes of a `dimensions` value. */
export const DIMENSION_AXES: readonly MeasureAxis[] = [
  { key: 'h', label: 'Height' },
  { key: 'w', label: 'Width' },
  { key: 'd', label: 'Depth', optional: true },
];

/** The axes of a `clearance` value, in the domain's order. */
export const CLEARANCE_AXES: readonly MeasureAxis[] = CLEARANCE_SIDES.map((side) => ({
  key: side,
  label: side.charAt(0).toUpperCase() + side.slice(1),
}));

/** The text typed for each axis, keyed by axis key. */
export type AxisTexts = Readonly<Record<string, string>>;

/** What the typed axes come to: a value to store (`undefined` clears), or why it cannot be. */
export type MeasureReading =
  | { readonly ok: true; readonly value: Readonly<Record<string, number>> | undefined }
  | { readonly ok: false; readonly problems: readonly string[] };

/**
 * Reads `texts` for `axes`: every axis blank clears the field; otherwise each entered axis must be
 * a number of 0 or more, and every axis that is not optional must be entered.
 */
export function readMeasure(axes: readonly MeasureAxis[], texts: AxisTexts): MeasureReading {
  const problems: string[] = [];
  const missing: string[] = [];
  const value: Record<string, number> = {};
  for (const axis of axes) {
    const parsed = parseNumber(texts[axis.key] ?? '');
    if (parsed === null) problems.push(`${axis.label}: not a number`);
    else if (parsed === undefined) {
      if (axis.optional !== true) missing.push(axis.label);
    } else if (parsed < 0) problems.push(`${axis.label}: cannot be below 0`);
    else value[axis.key] = parsed;
  }
  if (problems.length === 0 && Object.keys(value).length === 0)
    return { ok: true, value: undefined };
  if (missing.length > 0) problems.push(`Not saved until ${listOf(missing)} entered`);
  return problems.length > 0 ? { ok: false, problems } : { ok: true, value };
}

/** `['Top', 'Left']` → `Top and Left are`; one item → `Top is`. */
function listOf(labels: readonly string[]): string {
  if (labels.length === 1) return `${labels[0] ?? ''} is`;
  return `${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1] ?? ''} are`;
}

/** The stored value's axes as text; anything that is not a number shows blank. */
function textsOf(axes: readonly MeasureAxis[], value: unknown): AxisTexts {
  const stored = typeof value === 'object' && value !== null ? value : {};
  return Object.fromEntries(
    axes.map((axis) => {
      const number: unknown = (stored as Readonly<Record<string, unknown>>)[axis.key];
      return [axis.key, typeof number === 'number' ? String(number) : ''];
    }),
  );
}

/** Parses the encoded axis texts kept by {@link MeasureSetView}. */
function decode(json: string): AxisTexts {
  return JSON.parse(json) as AxisTexts;
}

/** Props of the shared measure renderer: a field's props plus the axes it shows. */
type MeasureSetProps = FieldProps<DimensionsField | ClearanceField> & {
  readonly axes: readonly MeasureAxis[];
};

/**
 * A set of lengths, one input per axis. The axes are typed and committed together: the texts are
 * kept as one encoded string in {@link useTypedText}, so a pause in typing or leaving any axis
 * commits the whole value, and a value changed elsewhere (an undo) replaces them all.
 */
function MeasureSetView({
  field,
  value,
  errors,
  warnings,
  onChange,
  readOnly,
  defaultUnit,
  axes,
}: MeasureSetProps) {
  const [problems, setProblems] = useState<readonly string[]>([]);
  const typed = useTypedText(JSON.stringify(textsOf(axes, value)), (json) => {
    const reading = readMeasure(axes, decode(json));
    setProblems(reading.ok ? [] : reading.problems);
    if (reading.ok) onChange(reading.value);
  });
  const texts = decode(typed.text);
  return (
    <>
      <IonItem lines="none">
        <IonLabel>
          <p>{labelOf(field)}</p>
        </IonLabel>
      </IonItem>
      {axes.map((axis) => (
        <IonItem key={axis.key}>
          <IonInput
            label={axis.label}
            labelPlacement="fixed"
            value={texts[axis.key] ?? ''}
            readonly={readOnly ?? false}
            inputmode="decimal"
            onIonInput={(event) => {
              typed.type(JSON.stringify({ ...texts, [axis.key]: event.detail.value ?? '' }));
            }}
            onIonBlur={typed.flush}
          >
            {defaultUnit !== undefined && (
              <IonLabel slot="end" color="medium">
                {defaultUnit}
              </IonLabel>
            )}
          </IonInput>
        </IonItem>
      ))}
      <FieldIssues errors={[...problems, ...errors]} warnings={warnings} />
    </>
  );
}

/** Height × width, with an optional depth. */
export function DimensionsFieldView(props: FieldProps<DimensionsField>) {
  return <MeasureSetView {...props} axes={DIMENSION_AXES} />;
}

/** Clearance on six sides. */
export function ClearanceFieldView(props: FieldProps<ClearanceField>) {
  return <MeasureSetView {...props} axes={CLEARANCE_AXES} />;
}
