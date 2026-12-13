/**
 * A class list's filters (Phase 5 C3; DECISIONS › List filters), as chips above the cards: one per
 * filter the class offers (its card's linked classes, such as Area, Power, Safety Circuit and
 * Network, then its custom pick-list and yes/no fields). Tapping a chip picks a value; options of a
 * filter whose field depends on another (Power on Area) cascade from the value chosen for it. The
 * active filters show as filled chips that clear with a tap, and "Clear filters" clears them all.
 *
 * @packageDocumentation
 */
import { IonChip, IonIcon, IonLabel, useIonAlert, type AlertInput } from '@ionic/react';
import { caretDown, closeCircle } from 'ionicons/icons';
import {
  CLASSES,
  filterField,
  listCard,
  USER_DATA,
  type ClassDefinition,
  type FieldDefinition,
} from '../../domain/index.ts';
import type { ListFilter } from '../../persistence/list-filters.ts';
import { useApp } from '../app-context.tsx';
import { ask, CANCEL } from '../ask.ts';
import { useProject } from '../projects/project-context.tsx';

/** A filter a list offers. */
export type FilterChoice =
  | {
      readonly kind: 'linked';
      /** The class filtered by; also the filter's key. */
      readonly key: string;
      readonly label: string;
      readonly field: { readonly target: string; readonly dependsOn?: string };
    }
  | {
      readonly kind: 'value';
      /** The field's path; also the filter's key. */
      readonly key: string;
      readonly label: string;
      readonly options: readonly FilterOption[];
    };

/** One value a filter may take. */
export interface FilterOption {
  readonly value: unknown;
  readonly label: string;
}

/** A filter the user chose, with its chip's text. */
export interface ChosenFilter {
  readonly key: string;
  readonly text: string;
  readonly filter: ListFilter;
}

/** The filters chosen, by key. */
export type ChosenFilters = Readonly<Record<string, ChosenFilter>>;

const named = (name: string) => (name === '' ? 'Unnamed' : name);

/** The options of a custom field that can filter: a pick-list's options, or Yes and No. */
function valueOptions(field: FieldDefinition): readonly FilterOption[] | undefined {
  if (field.hidden) return undefined;
  if (field.type === 'enum') return field.options;
  if (field.type === 'boolean') {
    return [
      { value: true, label: 'Yes' },
      { value: false, label: 'No' },
    ];
  }
  return undefined;
}

/**
 * The filters a list of `definition` (its effective definition) offers, in order: the classes its
 * card filters by, then its custom pick-list and yes/no fields.
 */
export function filterChoices(definition: ClassDefinition): FilterChoice[] {
  const linked = listCard(definition.id).filters.map((target): FilterChoice => ({
    kind: 'linked',
    key: target,
    label: CLASSES.get(target)?.label ?? target,
    field: filterField(definition, target),
  }));
  const custom = definition.fields.find((f) => f.id === USER_DATA);
  const values =
    custom?.type === 'group'
      ? custom.fields.flatMap((field): FilterChoice[] => {
          const options = valueOptions(field);
          return options === undefined
            ? []
            : [{ kind: 'value', key: `${USER_DATA}.${field.id}`, label: field.label, options }];
        })
      : [];
  return [...linked, ...values];
}

/**
 * The class a linked filter's options cascade from: the target of the field its own field depends
 * on (Area, for Power), if any.
 */
function cascadeSource(definition: ClassDefinition, choice: FilterChoice): string | undefined {
  if (choice.kind !== 'linked' || choice.field.dependsOn === undefined) return undefined;
  const source = definition.fields.find((f) => f.id === choice.field.dependsOn);
  return source?.type === 'reference' ? source.target : undefined;
}

/**
 * The record values a linked filter's options are read for (see `repository.linkOptions`): its
 * field's `dependsOn` field holding the record chosen for that field's class, so Power offers only
 * the chosen Area's.
 */
export function cascadeData(
  definition: ClassDefinition,
  choice: FilterChoice,
  chosen: ChosenFilters,
): Record<string, unknown> {
  const source = cascadeSource(definition, choice);
  const picked = source === undefined ? undefined : chosen[source]?.filter;
  return choice.kind === 'linked' &&
    choice.field.dependsOn !== undefined &&
    picked?.kind === 'linked'
    ? { [choice.field.dependsOn]: [picked.recordId] }
    : {};
}

/**
 * `chosen` with `next` set for `choice` (or cleared, when `next` is undefined), and the filters
 * cascading from it cleared too, since their value may no longer fit.
 */
export function withChoice(
  definition: ClassDefinition,
  chosen: ChosenFilters,
  choice: FilterChoice,
  next: ChosenFilter | undefined,
): ChosenFilters {
  const kept = Object.fromEntries(
    Object.entries(chosen).filter(([key]) => {
      if (key === choice.key) return false;
      const other = filterChoices(definition).find((c) => c.key === key);
      return other === undefined || cascadeSource(definition, other) !== choice.key;
    }),
  );
  return next === undefined ? kept : { ...kept, [choice.key]: next };
}

/** Props of {@link FilterBar}. */
export interface FilterBarProps {
  /** The class's effective definition. */
  readonly definition: ClassDefinition;
  readonly chosen: ChosenFilters;
  readonly onChange: (chosen: ChosenFilters) => void;
}

/** The chips of a class list's filters. Shows nothing when the class offers none. */
export function FilterBar({ definition, chosen, onChange }: FilterBarProps) {
  const { repository } = useApp();
  const project = useProject();
  const [present] = useIonAlert();
  const choices = filterChoices(definition);
  if (choices.length === 0) return null;

  const pick = async (choice: FilterChoice) => {
    const options: readonly FilterOption[] =
      choice.kind === 'value'
        ? choice.options
        : (
            await repository.linkOptions(
              project.id,
              choice.field,
              cascadeData(definition, choice, chosen),
            )
          ).map((option) => ({ value: option.id, label: named(option.name) }));
    if (options.length === 0) {
      void present({ header: `No ${choice.label} to filter by`, buttons: ['OK'] });
      return;
    }
    const inputs: AlertInput[] = options.map((option, index) => ({
      type: 'radio',
      label: option.label,
      value: index,
      checked: index === 0,
    }));
    const answer = await ask(present, {
      header: `Filter by ${choice.label}`,
      inputs,
      buttons: [CANCEL, { text: 'Filter', role: 'confirm' }],
    });
    const option = typeof answer?.value === 'number' ? options[answer.value] : undefined;
    if (option === undefined) return;
    const filter: ListFilter =
      choice.kind === 'linked'
        ? { kind: 'linked', recordId: String(option.value) }
        : { kind: 'value', path: choice.key, value: option.value };
    onChange(
      withChoice(definition, chosen, choice, {
        key: choice.key,
        text: `${choice.label}: ${option.label}`,
        filter,
      }),
    );
  };

  const active = choices.flatMap((choice) => {
    const picked = chosen[choice.key];
    return picked === undefined ? [] : [{ choice, picked }];
  });
  return (
    <div
      role="toolbar"
      aria-label="Filters"
      style={{ display: 'flex', overflowX: 'auto', whiteSpace: 'nowrap', padding: '0 12px' }}
    >
      {active.map(({ choice, picked }) => (
        <IonChip
          key={choice.key}
          color="primary"
          aria-label={`Clear filter ${picked.text}`}
          onClick={() => {
            onChange(withChoice(definition, chosen, choice, undefined));
          }}
          style={{ flex: 'none' }}
        >
          <IonLabel>{picked.text}</IonLabel>
          <IonIcon icon={closeCircle} aria-hidden="true" />
        </IonChip>
      ))}
      {choices
        .filter((choice) => chosen[choice.key] === undefined)
        .map((choice) => (
          <IonChip
            key={choice.key}
            outline
            onClick={() => {
              void pick(choice);
            }}
            style={{ flex: 'none' }}
          >
            <IonLabel>{choice.label}</IonLabel>
            <IonIcon icon={caretDown} aria-hidden="true" />
          </IonChip>
        ))}
      {active.length > 0 && (
        <IonChip
          onClick={() => {
            onChange({});
          }}
          style={{ flex: 'none' }}
        >
          <IonLabel>Clear filters</IonLabel>
        </IonChip>
      )}
    </div>
  );
}
