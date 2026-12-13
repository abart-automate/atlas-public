/**
 * The renderer registry (Phase 5 B1): one component per field type, chosen by the field's type,
 * never by class or field ID (DATA_MODEL › Field types). A type whose renderer is not built yet
 * shows its label and a note, so a form never breaks on it.
 *
 * @packageDocumentation
 */
import { IonItem, IonLabel } from '@ionic/react';
import type { FieldDefinition } from '../../domain/index.ts';
import type { FieldProps } from './field-props.ts';
import { ChildrenFieldView } from './children-field.tsx';
import { GroupFieldView } from './group-field.tsx';
import { ClearanceFieldView, DimensionsFieldView } from './measure-fields.tsx';
import { PortsFieldView } from './ports-field.tsx';
import { ReferenceFieldView } from './reference-field.tsx';
import {
  BooleanFieldView,
  DerivedFieldView,
  EnumFieldView,
  LongTextFieldView,
  NumberFieldView,
  TextFieldView,
} from './simple-fields.tsx';
import { SwitchPortsFieldView } from './switch-ports-field.tsx';
import { TableFieldView } from './table-field.tsx';

/** Renders `props.field` with the renderer for its type. Hidden fields render nothing. */
export function FieldView(props: FieldProps) {
  const { field } = props;
  if (field.hidden) return null;
  switch (field.type) {
    case 'text':
      return <TextFieldView {...props} field={field} />;
    case 'longText':
      return <LongTextFieldView {...props} field={field} />;
    case 'number':
      return <NumberFieldView {...props} field={field} />;
    case 'enum':
      return <EnumFieldView {...props} field={field} />;
    case 'boolean':
      return <BooleanFieldView {...props} field={field} />;
    case 'reference':
      return <ReferenceFieldView {...props} field={field} />;
    case 'derived':
      return <DerivedFieldView {...props} field={field} />;
    case 'dimensions':
      return <DimensionsFieldView {...props} field={field} />;
    case 'clearance':
      return <ClearanceFieldView {...props} field={field} />;
    case 'group':
      return <GroupFieldView {...props} field={field} />;
    case 'table':
      return <TableFieldView {...props} field={field} />;
    case 'ports':
      return <PortsFieldView {...props} field={field} />;
    case 'switchPorts':
      return <SwitchPortsFieldView {...props} field={field} />;
    case 'children':
      return <ChildrenFieldView {...props} field={field} />;
    default:
      return <PendingFieldView field={field} />;
  }
}

/** A field whose renderer comes in a later task. */
function PendingFieldView({ field }: { readonly field: FieldDefinition }) {
  return (
    <IonItem>
      <IonLabel>
        <p>{field.label}</p>
        <h3>Not editable here yet</h3>
      </IonLabel>
    </IonItem>
  );
}
