/**
 * The `reference` renderer (Phase 5 B2): the linked records by name, each opening its record, and a
 * picker of the live records of the target class that the field's filter allows (Panel by Area),
 * one or many as the field allows. Which records may be linked is the repository's
 * `linkOptions`, so the picker and the validation warning follow one rule.
 *
 * @packageDocumentation
 */
import {
  IonButton,
  IonButtons,
  IonCheckbox,
  IonContent,
  IonHeader,
  IonItem,
  IonLabel,
  IonList,
  IonModal,
  IonSearchbar,
  IonTitle,
  IonToolbar,
} from '@ionic/react';
import { useCallback, useState } from 'react';
import { naturalSortKey, type ReferenceField } from '../../domain/index.ts';
import type { LinkOption } from '../../persistence/record-repository.ts';
import { useApp } from '../app-context.tsx';
import { useCurrentTab } from '../current-tab.tsx';
import { useProject } from '../projects/project-context.tsx';
import { recordPath } from '../routes.ts';
import { useLoad } from '../use-load.ts';
import type { FieldProps } from './field-props.ts';
import { FieldIssues } from './simple-fields.tsx';

/** The IDs a reference value holds; anything else is none. */
export function linkedIdsOf(value: unknown): readonly string[] {
  return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : [];
}

/** What a name shows as when the record has none. */
const UNNAMED = '(no name)';

/** A link to one or more records of another class. */
export function ReferenceFieldView({
  field,
  value,
  errors,
  warnings,
  onChange,
  readOnly,
  data,
}: FieldProps<ReferenceField>) {
  const { repository } = useApp();
  const project = useProject();
  const tab = useCurrentTab();
  const chosen = linkedIdsOf(value);
  const readNames = useCallback(
    async () =>
      new Map(
        (await repository.linkOptions(project.id, { target: field.target }, {})).map((option) => [
          option.id,
          option.name,
        ]),
      ),
    [repository, project.id, field.target],
  );
  const names = useLoad(readNames);
  const [options, setOptions] = useState<readonly LinkOption[] | undefined>(undefined);
  const [failure, setFailure] = useState<string | undefined>(undefined);

  const openPicker = () => {
    setFailure(undefined);
    repository.linkOptions(project.id, field, data ?? {}).then(setOptions, (error: unknown) => {
      setFailure(`Could not read the ${field.label} list: ${String(error)}`);
    });
  };
  const nameOf = (id: string): string => {
    if (names.state !== 'ready') return '…';
    const name = names.value.get(id);
    return name === undefined ? 'Record not found' : name === '' ? UNNAMED : name;
  };

  return (
    <>
      <IonItem lines={chosen.length === 0 ? 'full' : 'none'}>
        <IonLabel>{field.required ? `${field.label} *` : field.label}</IonLabel>
        {!(readOnly ?? false) && (
          <IonButton slot="end" fill="clear" onClick={openPicker}>
            {chosen.length === 0 ? 'Choose' : 'Change'}
          </IonButton>
        )}
      </IonItem>
      {chosen.map((id) => (
        <IonItem key={id} routerLink={recordPath(project.id, tab, id)} detail>
          <IonLabel className="ion-padding-start">{nameOf(id)}</IonLabel>
        </IonItem>
      ))}
      <FieldIssues
        errors={failure === undefined ? errors : [failure, ...errors]}
        warnings={warnings}
      />
      <IonModal
        isOpen={options !== undefined}
        onDidDismiss={() => {
          setOptions(undefined);
        }}
      >
        {options !== undefined && (
          <LinkPicker
            title={field.label}
            options={options}
            chosen={chosen}
            multiple={field.multiple}
            onDone={(ids) => {
              setOptions(undefined);
              if (ids !== undefined) onChange(ids.length === 0 ? undefined : ids);
            }}
          />
        )}
      </IonModal>
    </>
  );
}

/** Props of {@link LinkPicker}. */
export interface LinkPickerProps {
  readonly title: string;
  readonly options: readonly LinkOption[];
  readonly chosen: readonly string[];
  readonly multiple: boolean;
  /** Called with the picked IDs (empty clears the link), or `undefined` on Cancel. */
  readonly onDone: (ids: readonly string[] | undefined) => void;
}

/**
 * The picker's page: a search box over the options' names, then the options. One link: a tap
 * picks it and closes, and "None" clears it. Many: tick them, then Done.
 */
export function LinkPicker({ title, options, chosen, multiple, onDone }: LinkPickerProps) {
  const [query, setQuery] = useState('');
  const [ticked, setTicked] = useState<readonly string[]>(chosen);
  const needle = naturalSortKey(query);
  const shown = options.filter((option) => needle === '' || option.sortKey.includes(needle));
  const toggle = (id: string) => {
    setTicked((now) => (now.includes(id) ? now.filter((other) => other !== id) : [...now, id]));
  };
  return (
    <>
      <IonHeader>
        <IonToolbar>
          <IonButtons slot="start">
            <IonButton
              onClick={() => {
                onDone(undefined);
              }}
            >
              Cancel
            </IonButton>
          </IonButtons>
          <IonTitle>{title}</IonTitle>
          {multiple && (
            <IonButtons slot="end">
              <IonButton
                strong
                onClick={() => {
                  onDone(options.map((option) => option.id).filter((id) => ticked.includes(id)));
                }}
              >
                Done
              </IonButton>
            </IonButtons>
          )}
        </IonToolbar>
        <IonToolbar>
          <IonSearchbar
            value={query}
            placeholder="Search"
            onIonInput={(event) => {
              setQuery(event.detail.value ?? '');
            }}
          />
        </IonToolbar>
      </IonHeader>
      <IonContent>
        <IonList>
          {!multiple && (
            <IonItem
              button
              detail={false}
              onClick={() => {
                onDone([]);
              }}
            >
              <IonLabel color="medium">None</IonLabel>
            </IonItem>
          )}
          {shown.map((option) =>
            multiple ? (
              <IonItem key={option.id}>
                <IonCheckbox
                  checked={ticked.includes(option.id)}
                  onIonChange={() => {
                    toggle(option.id);
                  }}
                >
                  {option.name === '' ? UNNAMED : option.name}
                </IonCheckbox>
              </IonItem>
            ) : (
              <IonItem
                key={option.id}
                button
                detail={false}
                aria-current={chosen.includes(option.id) ? 'true' : undefined}
                onClick={() => {
                  onDone([option.id]);
                }}
              >
                <IonLabel>{option.name === '' ? UNNAMED : option.name}</IonLabel>
              </IonItem>
            ),
          )}
          {shown.length === 0 && (
            <IonItem lines="none">
              <IonLabel color="medium">
                {options.length === 0 ? `No ${title} to choose from yet` : 'Nothing matches'}
              </IonLabel>
            </IonItem>
          )}
        </IonList>
      </IonContent>
    </>
  );
}
