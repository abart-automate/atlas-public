/**
 * The `switchPorts` renderer (Phase 5 B5): a switch's ports edited row by row, each with its
 * number, its VLAN and an optional link to one port elsewhere (DATA_MODEL › Ports and switch
 * links). The link is chosen in two steps, the record and then its port, from
 * `repository.links.portCandidates`: ports on a Network with the switch port's VLAN, and other
 * switches' ports as uplinks (DECISIONS › Uplinks). The link is stored once, on the switch port.
 * Bulk assignment and the network view are Phase 6.
 *
 * @packageDocumentation
 */
import {
  IonButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonItem,
  IonLabel,
  IonList,
  IonModal,
  IonNote,
  IonTitle,
  IonToolbar,
} from '@ionic/react';
import { useCallback, useState } from 'react';
import {
  CLASSES,
  compareNaturally,
  fieldPath,
  naturalSortKey,
  VLAN_ID_LIMITS,
  type NaturallySorted,
  type NumberField,
  type PortLink,
  type SwitchPortRow,
  type SwitchPortsField,
  type TextField,
} from '../../domain/index.ts';
import { linkedPortKey, type LinkedPort, type PortCandidate } from '../../persistence/links.ts';
import { useApp } from '../app-context.tsx';
import { useProject } from '../projects/project-context.tsx';
import { useLoad } from '../use-load.ts';
import { hasIssuesUnder, issuesAt, type FieldProps } from './field-props.ts';
import { FieldView } from './field-view.tsx';
import { RowList, type RowSummary, type RowUpdate } from './row-list.tsx';
import { FieldIssues } from './simple-fields.tsx';
import { rowsOf } from './table-field.tsx';

/** The switch port's number, edited like any text field. */
const NUMBER_FIELD: TextField = {
  id: 'number',
  type: 'text',
  label: 'Port number',
  required: false,
  hidden: false,
};

/** The switch port's VLAN, edited like any whole number within the VLAN limits. */
const VLAN_FIELD: NumberField = {
  id: 'vlanId',
  type: 'number',
  label: 'VLAN',
  required: false,
  hidden: false,
  ...VLAN_ID_LIMITS,
};

/** What a record shows as when it has no name. */
const UNNAMED = '(no name)';

/** A port's label: `Port 3`, or `Port (no number)`. */
function portLabel(number: string): string {
  const trimmed = number.trim();
  return trimmed === '' ? 'Port (no number)' : `Port ${trimmed}`;
}

/** What a link shows as: `MCC-1 › Port 3`, or a note when its port is gone. */
export function linkText(found: LinkedPort | undefined): string {
  if (found === undefined) return 'Linked port not found';
  return `${found.recordName === '' ? UNNAMED : found.recordName} › ${portLabel(found.portNumber)}`;
}

/** A switch port's summary: its number, then its VLAN and link. */
export function switchPortSummary(
  row: SwitchPortRow,
  linked: ReadonlyMap<string, LinkedPort>,
): RowSummary {
  const parts = [
    row.vlanId === undefined ? '' : `VLAN ${String(row.vlanId)}`,
    row.link === undefined ? '' : linkText(linked.get(linkedPortKey(row.link))),
  ];
  return { title: portLabel(row.number), detail: parts.filter((p) => p !== '').join(' · ') };
}

/** A switch's ports. */
export function SwitchPortsFieldView({
  field,
  path,
  value,
  errors,
  warnings,
  onChange,
  readOnly,
  recordId,
  innerIssues,
}: FieldProps<SwitchPortsField>) {
  const { repository } = useApp();
  const rows = rowsOf(value) as readonly SwitchPortRow[];
  const links = rows.flatMap((row) => (row.link === undefined ? [] : [row.link]));
  const linksKey = JSON.stringify(links);
  const readLinked = useCallback(
    () => repository.links.linkedPorts(JSON.parse(linksKey) as PortLink[]),
    [repository, linksKey],
  );
  const loaded = useLoad(readLinked);
  const linked = loaded.state === 'ready' ? loaded.value : new Map<string, LinkedPort>();
  return (
    <RowList<SwitchPortRow>
      field={field}
      rows={rows}
      errors={errors}
      warnings={warnings}
      readOnly={readOnly ?? false}
      canAdd
      newRow={(id) => ({ id, number: '' })}
      summary={(row) => switchPortSummary(row, linked)}
      rowHasIssues={(index) => hasIssuesUnder(innerIssues, fieldPath(path, String(index)))}
      onRowsChange={onChange}
      editor={(row, index, update) => (
        <SwitchPortEditor
          row={row}
          path={fieldPath(path, String(index))}
          switchId={recordId ?? ''}
          taken={links}
          linked={linked}
          update={update}
          readOnly={readOnly ?? false}
          {...(innerIssues === undefined ? {} : { innerIssues })}
        />
      )}
    />
  );
}

/** Props of {@link SwitchPortEditor}. */
interface SwitchPortEditorProps {
  readonly row: SwitchPortRow;
  /** The row's path, such as `switchPorts.0`. */
  readonly path: string;
  readonly switchId: string;
  /** Links held by this switch's rows, so the picker leaves those ports out even before a save. */
  readonly taken: readonly PortLink[];
  readonly linked: ReadonlyMap<string, LinkedPort>;
  readonly update: RowUpdate<SwitchPortRow>;
  readonly readOnly: boolean;
  readonly innerIssues?: FieldProps['innerIssues'];
}

/** `row` with `changes`; a change to `undefined` takes the VLAN or link away. */
function rowWith(
  row: SwitchPortRow,
  changes: { readonly vlanId?: number | undefined; readonly link?: PortLink | undefined },
): SwitchPortRow {
  const next = { ...row, ...changes };
  return {
    id: next.id,
    number: next.number,
    ...(next.vlanId === undefined ? {} : { vlanId: next.vlanId }),
    ...(next.link === undefined ? {} : { link: next.link }),
  };
}

/** One switch port's number, VLAN and link, in its sheet. */
function SwitchPortEditor({
  row,
  path,
  switchId,
  taken,
  linked,
  update,
  readOnly,
  innerIssues,
}: SwitchPortEditorProps) {
  const [picking, setPicking] = useState(false);
  const linkPath = fieldPath(path, 'link');
  return (
    <>
      <FieldView
        field={NUMBER_FIELD}
        path={fieldPath(path, 'number')}
        value={row.number}
        {...issuesAt(innerIssues, fieldPath(path, 'number'))}
        onChange={(number) => {
          update((latest) => ({ ...latest, number: typeof number === 'string' ? number : '' }));
        }}
        readOnly={readOnly}
      />
      <FieldView
        field={VLAN_FIELD}
        path={fieldPath(path, 'vlanId')}
        value={row.vlanId === undefined ? undefined : { value: row.vlanId }}
        {...issuesAt(innerIssues, fieldPath(path, 'vlanId'))}
        onChange={(next) => {
          update((latest) => {
            const vlanId =
              typeof next === 'object' && next !== null && 'value' in next ? next.value : undefined;
            return rowWith(latest, { vlanId: typeof vlanId === 'number' ? vlanId : undefined });
          });
        }}
        readOnly={readOnly}
      />
      <IonItem>
        <IonLabel>
          <p>Linked to</p>
          <h3>{row.link === undefined ? 'None' : linkText(linked.get(linkedPortKey(row.link)))}</h3>
        </IonLabel>
        {!readOnly && (
          <IonButton
            slot="end"
            fill="clear"
            onClick={() => {
              setPicking(true);
            }}
          >
            {row.link === undefined ? 'Choose' : 'Change'}
          </IonButton>
        )}
      </IonItem>
      <FieldIssues {...issuesAt(innerIssues, linkPath)} />
      <IonModal
        isOpen={picking}
        onDidDismiss={() => {
          setPicking(false);
        }}
      >
        {picking && (
          <PortLinkPicker
            switchId={switchId}
            {...(row.vlanId === undefined ? {} : { vlanId: row.vlanId })}
            taken={taken}
            hasLink={row.link !== undefined}
            onDone={(link) => {
              setPicking(false);
              if (link !== undefined)
                update((latest) => rowWith(latest, { link: link ?? undefined }));
            }}
          />
        )}
      </IonModal>
    </>
  );
}

/** Props of {@link PortLinkPicker}. */
export interface PortLinkPickerProps {
  readonly switchId: string;
  readonly vlanId?: number;
  readonly taken: readonly PortLink[];
  /** Whether the switch port holds a link now, so Unlink is offered. */
  readonly hasLink: boolean;
  /** The chosen port; `null` to unlink; `undefined` when cancelled. */
  readonly onDone: (link: PortLink | null | undefined) => void;
}

/** `text` in the lists' natural order, with `id` to break ties. */
function sortable(text: string, id: string): NaturallySorted {
  return { sortKey: naturalSortKey(text), id };
}

/** The candidates grouped by record, records in name order, each record's ports in number order. */
export function candidatesByRecord(
  candidates: readonly PortCandidate[],
): { readonly first: PortCandidate; readonly ports: readonly PortCandidate[] }[] {
  const groups = new Map<string, PortCandidate[]>();
  for (const candidate of candidates) {
    groups.set(candidate.recordId, [...(groups.get(candidate.recordId) ?? []), candidate]);
  }
  return [...groups.values()]
    .map((ports) => ({
      first: ports[0] as PortCandidate, // each group holds at least the port that made it
      ports: [...ports].sort((a, b) =>
        compareNaturally(sortable(a.portNumber, a.portId), sortable(b.portNumber, b.portId)),
      ),
    }))
    .sort((a, b) =>
      compareNaturally(
        sortable(a.first.recordName, a.first.recordId),
        sortable(b.first.recordName, b.first.recordId),
      ),
    );
}

/** The link picker: first the records with free ports, then the chosen record's ports. */
export function PortLinkPicker({ switchId, vlanId, taken, hasLink, onDone }: PortLinkPickerProps) {
  const { repository } = useApp();
  const project = useProject();
  const [recordId, setRecordId] = useState<string | undefined>(undefined);
  const readCandidates = useCallback(
    () =>
      repository.links.portCandidates(project.id, {
        switchId,
        ...(vlanId === undefined ? {} : { vlanId }),
      }),
    [repository, project.id, switchId, vlanId],
  );
  const loaded = useLoad(readCandidates);
  const takenKeys = new Set(taken.map(linkedPortKey));
  const candidates =
    loaded.state === 'ready'
      ? loaded.value.filter((candidate) => !takenKeys.has(linkedPortKey(candidate)))
      : [];
  const groups = candidatesByRecord(candidates);
  const chosen = groups.find((group) => group.first.recordId === recordId);

  return (
    <>
      <IonHeader>
        <IonToolbar>
          <IonButtons slot="start">
            {chosen === undefined ? (
              <IonButton
                onClick={() => {
                  onDone(undefined);
                }}
              >
                Cancel
              </IonButton>
            ) : (
              <IonButton
                onClick={() => {
                  setRecordId(undefined);
                }}
              >
                ‹ Back
              </IonButton>
            )}
          </IonButtons>
          <IonTitle>
            {chosen === undefined ? 'Link to' : chosen.first.recordName || UNNAMED}
          </IonTitle>
        </IonToolbar>
      </IonHeader>
      <IonContent>
        <IonList>
          {chosen === undefined && hasLink && (
            <IonItem
              button
              onClick={() => {
                onDone(null);
              }}
            >
              <IonLabel color="danger">Unlink</IonLabel>
            </IonItem>
          )}
          {chosen === undefined &&
            groups.map(({ first, ports }) => (
              <IonItem
                key={first.recordId}
                button
                detail
                onClick={() => {
                  setRecordId(first.recordId);
                }}
              >
                <IonLabel>
                  <h3>{first.recordName === '' ? UNNAMED : first.recordName}</h3>
                  <p>
                    {CLASSES.get(first.classId)?.label ?? first.classId} ·{' '}
                    {ports.length === 1 ? '1 free port' : `${String(ports.length)} free ports`}
                  </p>
                </IonLabel>
              </IonItem>
            ))}
          {chosen?.ports.map((port) => (
            <IonItem
              key={port.portId}
              button
              onClick={() => {
                onDone({ recordId: port.recordId, portId: port.portId });
              }}
            >
              <IonLabel>{portLabel(port.portNumber)}</IonLabel>
              {port.uplink && (
                <IonNote slot="end" color="medium">
                  Uplink
                </IonNote>
              )}
            </IonItem>
          ))}
          {loaded.state === 'ready' && groups.length === 0 && (
            <IonItem lines="none">
              <IonLabel color="medium">
                {vlanId === undefined
                  ? 'No free uplink ports. Set the VLAN to see ports on its Networks.'
                  : `No free ports on VLAN ${String(vlanId)}`}
              </IonLabel>
            </IonItem>
          )}
        </IonList>
      </IonContent>
    </>
  );
}
