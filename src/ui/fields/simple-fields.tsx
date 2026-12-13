/**
 * Renderers for the simple field types (Phase 5 B1): text, long text, number with unit, pick-list,
 * yes/no, and derived (read-only). One component per type, chosen by type only.
 *
 * @packageDocumentation
 */
import {
  IonInput,
  IonItem,
  IonLabel,
  IonNote,
  IonSelect,
  IonSelectOption,
  IonTextarea,
  IonToggle,
} from '@ionic/react';
import { useState } from 'react';
import type {
  BooleanField,
  DerivedField,
  EnumField,
  LongTextField,
  NumberField,
  TextField,
} from '../../domain/index.ts';
import type { FieldProps } from './field-props.ts';
import { useTypedText } from './use-typed-text.ts';

/** The field's errors and warnings, under it. */
export function FieldIssues({
  errors,
  warnings,
}: {
  readonly errors: readonly string[];
  readonly warnings: readonly string[];
}) {
  if (errors.length === 0 && warnings.length === 0) return null;
  return (
    <div className="field-issues ion-padding-horizontal">
      {errors.map((message) => (
        <IonNote key={`e ${message}`} color="danger" role="alert">
          <p>{message}</p>
        </IonNote>
      ))}
      {warnings.map((message) => (
        <IonNote key={`w ${message}`} color="warning">
          <p>{message}</p>
        </IonNote>
      ))}
    </div>
  );
}

/** The label with a mark when the field is required. */
export function labelOf(field: { readonly label: string; readonly required: boolean }): string {
  return field.required ? `${field.label} *` : field.label;
}

/** Text as stored: blank text clears the field. */
function storedText(text: string): string | undefined {
  return text.trim() === '' ? undefined : text;
}

/**
 * A single-line text field. An empty one starts with its `prefill`, which is never stored by
 * itself.
 */
export function TextFieldView({
  field,
  value,
  errors,
  warnings,
  onChange,
  readOnly,
  prefill = '',
}: FieldProps<TextField>) {
  const stored = typeof value === 'string' && value !== '' ? value : prefill;
  const typed = useTypedText(stored, (text) => {
    onChange(text.trim() === prefill.trim() ? undefined : storedText(text));
  });
  return (
    <>
      <IonItem>
        <IonInput
          label={labelOf(field)}
          labelPlacement="stacked"
          value={typed.text}
          readonly={readOnly ?? false}
          {...(field.help === undefined ? {} : { helperText: field.help })}
          inputmode={field.format === undefined ? 'text' : 'decimal'}
          onIonInput={(event) => {
            typed.type(event.detail.value ?? '');
          }}
          onIonBlur={typed.flush}
        />
      </IonItem>
      <FieldIssues errors={errors} warnings={warnings} />
    </>
  );
}

/** A multi-line text field that grows as it fills. */
export function LongTextFieldView({
  field,
  value,
  errors,
  warnings,
  onChange,
  readOnly,
}: FieldProps<LongTextField>) {
  const typed = useTypedText(typeof value === 'string' ? value : '', (text) => {
    onChange(storedText(text));
  });
  return (
    <>
      <IonItem>
        <IonTextarea
          label={labelOf(field)}
          labelPlacement="stacked"
          autoGrow
          value={typed.text}
          readonly={readOnly ?? false}
          {...(field.help === undefined ? {} : { helperText: field.help })}
          onIonInput={(event) => {
            typed.type(event.detail.value ?? '');
          }}
          onIonBlur={typed.flush}
        />
      </IonItem>
      <FieldIssues errors={errors} warnings={warnings} />
    </>
  );
}

/** The number in `text`, `undefined` for blank, or `null` when it is not a number. */
export function parseNumber(text: string): number | undefined | null {
  const trimmed = text.trim().replace(',', '.');
  if (trimmed === '') return undefined;
  if (!/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(trimmed)) return null;
  return Number(trimmed);
}

/** A number, with its unit after the input. */
export function NumberFieldView({
  field,
  value,
  errors,
  warnings,
  onChange,
  readOnly,
  defaultUnit,
}: FieldProps<NumberField>) {
  const stored =
    typeof value === 'object' &&
    value !== null &&
    'value' in value &&
    typeof value.value === 'number'
      ? String(value.value)
      : '';
  const [notNumber, setNotNumber] = useState(false);
  const typed = useTypedText(stored, (text) => {
    const parsed = parseNumber(text);
    setNotNumber(parsed === null);
    if (parsed !== null) onChange(parsed === undefined ? undefined : { value: parsed });
  });
  const unit = field.unit ?? defaultUnit;
  return (
    <>
      <IonItem>
        <IonInput
          label={labelOf(field)}
          labelPlacement="stacked"
          value={typed.text}
          readonly={readOnly ?? false}
          {...(field.help === undefined ? {} : { helperText: field.help })}
          inputmode={field.integer === true && (field.min ?? 0) >= 0 ? 'numeric' : 'decimal'}
          onIonInput={(event) => {
            typed.type(event.detail.value ?? '');
          }}
          onIonBlur={typed.flush}
        >
          {unit !== undefined && (
            <IonLabel slot="end" color="medium">
              {unit}
            </IonLabel>
          )}
        </IonInput>
      </IonItem>
      <FieldIssues errors={notNumber ? ['Not a number', ...errors] : errors} warnings={warnings} />
    </>
  );
}

/** Value of the "none" choice, which clears a pick-list. */
const NONE = '';

/** A pick-list. It commits at once; "None" clears it. */
export function EnumFieldView({
  field,
  value,
  errors,
  warnings,
  onChange,
  readOnly,
}: FieldProps<EnumField>) {
  return (
    <>
      <IonItem>
        <IonSelect
          label={labelOf(field)}
          labelPlacement="stacked"
          interface="action-sheet"
          placeholder="None"
          value={typeof value === 'string' ? value : NONE}
          disabled={readOnly ?? false}
          onIonChange={(event) => {
            const picked: unknown = event.detail.value;
            onChange(typeof picked === 'string' && picked !== NONE ? picked : undefined);
          }}
        >
          <IonSelectOption value={NONE}>None</IonSelectOption>
          {field.options.map((option) => (
            <IonSelectOption key={option.value} value={option.value}>
              {option.label}
            </IonSelectOption>
          ))}
        </IonSelect>
      </IonItem>
      <FieldIssues errors={errors} warnings={warnings} />
    </>
  );
}

/** A yes/no switch. It commits at once. */
export function BooleanFieldView({
  field,
  value,
  errors,
  warnings,
  onChange,
  readOnly,
}: FieldProps<BooleanField>) {
  return (
    <>
      <IonItem>
        <IonToggle
          checked={value === true}
          disabled={readOnly ?? false}
          onIonChange={(event) => {
            onChange(event.detail.checked);
          }}
        >
          {labelOf(field)}
        </IonToggle>
      </IonItem>
      <FieldIssues errors={errors} warnings={warnings} />
    </>
  );
}

/** A worked-out value: shown, never edited. */
export function DerivedFieldView({ field, derived }: FieldProps<DerivedField>) {
  return (
    <IonItem>
      <IonLabel>
        <p>{field.label}</p>
        <h3>{derived === undefined || derived === '' ? '—' : derived}</h3>
      </IonLabel>
    </IonItem>
  );
}
