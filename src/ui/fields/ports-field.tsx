/**
 * The `ports` renderer (Phase 5 B4): each port's number, its Network, and the parameters that
 * Network's protocol asks for (DATA_MODEL › Ports and switch links). An empty IP address starts
 * with the Network's prefix, which is never stored by itself (DECISIONS › IP prefill). Nothing
 * here names a protocol or a class: the parameters and the starting text come from
 * `repository.networks.portForm`, and the Network class from the domain.
 *
 * @packageDocumentation
 */
import { IonButton, IonItem, IonLabel, IonModal } from '@ionic/react';
import { useCallback, useState } from 'react';
import {
  defaultValues,
  fieldPath,
  PORT_NETWORK_CLASS_ID,
  withValueAt,
  type PortRow,
  type PortsField,
  type SimpleValue,
  type TextField,
} from '../../domain/index.ts';
import type { LinkOption } from '../../persistence/record-repository.ts';
import { useApp } from '../app-context.tsx';
import { useProject } from '../projects/project-context.tsx';
import { useLoad } from '../use-load.ts';
import { hasIssuesUnder, issuesAt, type FieldProps } from './field-props.ts';
import { FieldView } from './field-view.tsx';
import { LinkPicker } from './reference-field.tsx';
import { RowList, type RowSummary, type RowUpdate } from './row-list.tsx';
import { FieldIssues } from './simple-fields.tsx';
import { rowsOf } from './table-field.tsx';
import { valueText } from './value-text.ts';

/** The port number, edited like any text field. */
const NUMBER_FIELD: TextField = {
  id: 'number',
  type: 'text',
  label: 'Port number',
  required: false,
  hidden: false,
};

/** A port's summary: its number, then its Network's name and its parameters. */
export function portSummary(port: PortRow, networkName: string | undefined): RowSummary {
  const number = port.number.trim();
  const params = Object.values(port.params).map((param) => valueText(param));
  return {
    title: number === '' ? 'Port (no number)' : `Port ${number}`,
    detail: [networkName ?? '', ...params].filter((text) => text !== '').join(' · '),
  };
}

/** Network ports. */
export function PortsFieldView({
  field,
  path,
  value,
  errors,
  warnings,
  onChange,
  readOnly,
  innerIssues,
}: FieldProps<PortsField>) {
  const { repository } = useApp();
  const project = useProject();
  const readNetworks = useCallback(
    () => repository.linkOptions(project.id, { target: PORT_NETWORK_CLASS_ID }, {}),
    [repository, project.id],
  );
  const networks = useLoad(readNetworks);
  const options = networks.state === 'ready' ? networks.value : [];
  const nameOf = (id: string) => options.find((option) => option.id === id)?.name;
  const rows = rowsOf(value) as readonly PortRow[];
  return (
    <RowList<PortRow>
      field={field}
      rows={rows}
      errors={errors}
      warnings={warnings}
      readOnly={readOnly ?? false}
      canAdd={field.maxCount === undefined || rows.length < field.maxCount}
      newRow={(id) => ({ id, number: '', networkId: '', params: {} })}
      summary={(port) => portSummary(port, nameOf(port.networkId))}
      rowHasIssues={(index) => hasIssuesUnder(innerIssues, fieldPath(path, String(index)))}
      onRowsChange={onChange}
      editor={(port, index, update) => (
        <PortEditor
          port={port}
          path={fieldPath(path, String(index))}
          networks={options}
          update={update}
          readOnly={readOnly ?? false}
          {...(innerIssues === undefined ? {} : { innerIssues })}
        />
      )}
    />
  );
}

/** Props of {@link PortEditor}. */
interface PortEditorProps {
  readonly port: PortRow;
  /** The port's path, such as `ports.0`. */
  readonly path: string;
  readonly networks: readonly LinkOption[];
  readonly update: RowUpdate<PortRow>;
  readonly readOnly: boolean;
  readonly innerIssues?: FieldProps['innerIssues'];
}

/** One port's number, Network and parameters, in its sheet. */
function PortEditor({ port, path, networks, update, readOnly, innerIssues }: PortEditorProps) {
  const { repository } = useApp();
  const [picking, setPicking] = useState(false);
  const { networkId } = port;
  const readForm = useCallback(
    () => (networkId === '' ? Promise.resolve(undefined) : repository.networks.portForm(networkId)),
    [repository, networkId],
  );
  const form = useLoad(readForm);

  /**
   * Moves the port to Network `next`. When its protocol is known, the parameters it also has are
   * kept and the others start from their defaults; otherwise every parameter is kept, so choosing
   * the old Network again loses nothing.
   */
  const changeNetwork = async (next: string) => {
    const nextForm = next === '' ? undefined : await repository.networks.portForm(next);
    update((latest) => {
      if (nextForm === undefined) return { ...latest, networkId: next };
      const { fields } = nextForm;
      const kept = Object.fromEntries(
        Object.entries(latest.params).filter(([id]) => fields.some((f) => f.id === id)),
      );
      const params = { ...defaultValues(fields), ...kept } as Readonly<Record<string, SimpleValue>>;
      return { ...latest, networkId: next, params };
    });
  };

  const networkName = networks.find((option) => option.id === networkId)?.name;
  const networkPath = fieldPath(path, 'networkId');
  return (
    <>
      <FieldView
        field={NUMBER_FIELD}
        path={fieldPath(path, 'number')}
        value={port.number}
        {...issuesAt(innerIssues, fieldPath(path, 'number'))}
        onChange={(number) => {
          update((latest) => ({ ...latest, number: typeof number === 'string' ? number : '' }));
        }}
        readOnly={readOnly}
      />
      <IonItem>
        <IonLabel>
          <p>Network</p>
          <h3>{networkId === '' ? 'None' : (networkName ?? 'Record not found')}</h3>
        </IonLabel>
        {!readOnly && (
          <IonButton
            slot="end"
            fill="clear"
            onClick={() => {
              setPicking(true);
            }}
          >
            {networkId === '' ? 'Choose' : 'Change'}
          </IonButton>
        )}
      </IonItem>
      <FieldIssues {...issuesAt(innerIssues, networkPath)} />
      <IonModal
        isOpen={picking}
        onDidDismiss={() => {
          setPicking(false);
        }}
      >
        {picking && (
          <LinkPicker
            title="Network"
            options={networks}
            chosen={networkId === '' ? [] : [networkId]}
            multiple={false}
            onDone={(ids) => {
              setPicking(false);
              if (ids !== undefined) void changeNetwork(ids[0] ?? '');
            }}
          />
        )}
      </IonModal>
      {networkId === '' && (
        <IonItem lines="none">
          <IonLabel color="medium">Choose a Network to enter this port's settings</IonLabel>
        </IonItem>
      )}
      {form.state === 'ready' && form.value === undefined && networkId !== '' && (
        <IonItem lines="none">
          <IonLabel color="medium">This Network has no protocol yet</IonLabel>
        </IonItem>
      )}
      {form.state === 'ready' &&
        form.value?.fields.map((param) => {
          const paramPath = fieldPath(fieldPath(path, 'params'), param.id);
          const prefill = form.value?.prefill[param.id];
          return (
            <FieldView
              key={param.id}
              field={param}
              path={paramPath}
              value={port.params[param.id]}
              {...issuesAt(innerIssues, paramPath)}
              onChange={(next) => {
                update((latest) => ({
                  ...latest,
                  params: withValueAt(latest.params, param.id, next) as Readonly<
                    Record<string, SimpleValue>
                  >,
                }));
              }}
              readOnly={readOnly}
              {...(prefill === undefined ? {} : { prefill })}
            />
          );
        })}
    </>
  );
}
