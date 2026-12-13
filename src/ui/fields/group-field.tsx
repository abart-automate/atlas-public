/**
 * The `group` renderer (Phase 5 B3): a heading, then the group's own fields through the same
 * registry, so a nested field looks and behaves as it would at the top level. Groups nest at most
 * two levels (DATA_MODEL › Composition rules); a nested group is indented under its parent.
 *
 * @packageDocumentation
 */
import { IonItemDivider, IonItemGroup, IonLabel } from '@ionic/react';
import { useEffect, useRef } from 'react';
import {
  applicableFields,
  fieldPath,
  withValueAt,
  type FieldDefinition,
  type GroupField,
} from '../../domain/index.ts';
import type { FieldProps } from './field-props.ts';
import { FieldView } from './field-view.tsx';
import { FieldIssues, labelOf } from './simple-fields.tsx';

/** How far a group inside a group is indented under its parent. */
const NESTED_INDENT = { paddingInlineStart: '16px' } as const;

/** A group value as an object; anything else is an empty group. */
function groupValueOf(value: unknown): Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : {};
}

/** Nested fields: a heading with the group's label and issues, then each field that applies. */
export function GroupFieldView(props: FieldProps<GroupField>) {
  const { field, path, value, errors, warnings, onChange, data } = props;
  // The latest group value, so two nested fields committing before a re-render (one on blur,
  // another after its pause) each build on the other's change rather than the stale prop.
  const shown = groupValueOf(value);
  const latest = useRef(shown);
  useEffect(() => {
    latest.current = groupValueOf(value);
  }, [value]);

  /** Props of a nested field when the form gives none: read from and written to the group value. */
  const fromGroupValue = (child: FieldDefinition, childPath: string): FieldProps => ({
    field: child,
    path: childPath,
    value: shown[child.id],
    errors: [],
    warnings: [],
    onChange: (next) => {
      const updated = withValueAt(latest.current, child.id, next);
      latest.current = updated;
      onChange(Object.keys(updated).length === 0 ? undefined : updated);
    },
    ...(props.readOnly === undefined ? {} : { readOnly: props.readOnly }),
    ...(props.defaultUnit === undefined ? {} : { defaultUnit: props.defaultUnit }),
    ...(data === undefined ? {} : { data }),
  });
  const nested = props.nested ?? fromGroupValue;
  // Conditions are on the record root, so they can be judged only when the form gives the data.
  const fields = data === undefined ? field.fields : applicableFields(field.fields, data);
  const depth = path.split('.').length;

  return (
    <IonItemGroup {...(depth > 1 ? { style: NESTED_INDENT } : {})}>
      <IonItemDivider>
        <IonLabel>{labelOf(field)}</IonLabel>
      </IonItemDivider>
      <FieldIssues errors={errors} warnings={warnings} />
      {fields.map((child) => {
        const childPath = fieldPath(path, child.id);
        return <FieldView key={child.id} {...nested(child, childPath)} />;
      })}
    </IonItemGroup>
  );
}
