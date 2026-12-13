/**
 * The form's sections (Phase 5 B7): one collapsible section per form section of the class (a
 * shared group, a nested group, the class's own fields, or the user's custom fields), each with
 * its own completion %, and the record's % for the page header (DECISIONS › Form sections). Which
 * sections the user collapsed is kept per class in the `collapsedSections` setting.
 *
 * The sections know nothing of saving: the form gives each field's props, so a draft and a stored
 * record render the same way (B8).
 *
 * @packageDocumentation
 */
import {
  IonAccordion,
  IonAccordionGroup,
  IonItem,
  IonLabel,
  IonNote,
  type AccordionGroupCustomEvent,
} from '@ionic/react';
import { useCallback, useEffect, useState } from 'react';
import {
  applicableFields,
  completionPercent,
  NOTHING_REQUIRED,
  type ClassDefinition,
  type Completion,
  type FieldDefinition,
  type RecordCompletion,
  type Section,
} from '../../domain/index.ts';
import { useApp } from '../app-context.tsx';
import type { FieldProps } from '../fields/field-props.ts';
import { FieldView } from '../fields/field-view.tsx';

/** Props of {@link FormSections}. */
export interface FormSectionsProps {
  /** The class's effective definition (custom fields added, required overrides applied). */
  readonly definition: ClassDefinition;
  /** The record's values, to leave out sections whose fields do not apply. */
  readonly data: Readonly<Record<string, unknown>>;
  /** The record's completion, worked out with the same definition. */
  readonly completion: RecordCompletion;
  /** The props of top-level field `field` at `path`, built by the form. */
  readonly fieldProps: (field: FieldDefinition, path: string) => FieldProps;
  /** IDs of the sections shown collapsed. */
  readonly collapsed: readonly string[];
  /** Reports the new collapsed IDs when the user opens or closes a section. */
  readonly onCollapsedChange: (collapsed: readonly string[]) => void;
}

/** A section as shown: its fields that apply and are not hidden, and its completion. */
interface ShownSection {
  readonly section: Section;
  readonly fields: readonly FieldDefinition[];
  readonly completion: Completion;
}

/** Whether `field` shows anything: not hidden, and for a group, some field of its own shows. */
function shows(field: FieldDefinition): boolean {
  if (field.hidden) return false;
  return field.type !== 'group' || field.fields.some(shows);
}

/**
 * The sections of `definition` that show something for `data`, in order. A section whose fields
 * are all hidden or do not apply (a protocol's settings before a protocol is chosen) is left out.
 */
export function shownSections(
  definition: ClassDefinition,
  data: Readonly<Record<string, unknown>>,
  completion: RecordCompletion,
): ShownSection[] {
  const fields = new Map(
    applicableFields(definition.fields, data)
      .filter(shows)
      .map((field) => [field.id, field]),
  );
  const completions = new Map(completion.sections.map((section) => [section.id, section]));
  return definition.sections.flatMap((section) => {
    const shown = section.fieldIds.flatMap((id) => fields.get(id) ?? []);
    if (shown.length === 0) return [];
    return [
      { section, fields: shown, completion: completions.get(section.id) ?? NOTHING_REQUIRED },
    ];
  });
}

/**
 * Whether `field` is the whole of `section` and a group of the same ID (a nested group such as
 * Nameplate, or Custom fields): the section's header then stands for the group's heading.
 */
function isSectionGroup(section: Section, fields: readonly FieldDefinition[]): boolean {
  const [only] = fields;
  return fields.length === 1 && only?.type === 'group' && only.id === section.id;
}

/** A completion as the text shown: `60%`. */
function percentText(completion: Completion): string {
  return `${String(completionPercent(completion))}%`;
}

/** The form's sections as accordions, open unless the user collapsed them. */
export function FormSections(props: FormSectionsProps) {
  const { definition, data, completion, fieldProps, collapsed, onCollapsedChange } = props;
  const sections = shownSections(definition, data, completion);
  const expanded = sections
    .map(({ section }) => section.id)
    .filter((id) => !collapsed.includes(id));

  const onChange = (event: AccordionGroupCustomEvent<string | string[] | null | undefined>) => {
    // Inputs inside the sections fire ionChange too, and it bubbles up to the group.
    if (event.target !== event.currentTarget) return;
    const open = [event.detail.value ?? []].flat();
    const shownIds = sections.map(({ section }) => section.id);
    // Sections not shown now (their fields do not apply) keep the state the user gave them.
    const kept = collapsed.filter((id) => !shownIds.includes(id));
    onCollapsedChange([...kept, ...shownIds.filter((id) => !open.includes(id))]);
  };

  return (
    <IonAccordionGroup multiple value={expanded} onIonChange={onChange}>
      {sections.map(({ section, fields, completion: done }) => (
        <IonAccordion key={section.id} value={section.id}>
          <IonItem slot="header">
            <IonLabel>{section.label}</IonLabel>
            <IonNote slot="end">{percentText(done)}</IonNote>
          </IonItem>
          <div slot="content">
            {fields.map((field) => (
              <FieldView
                key={field.id}
                {...fieldProps(field, field.id)}
                bare={isSectionGroup(section, fields)}
              />
            ))}
          </div>
        </IonAccordion>
      ))}
    </IonAccordionGroup>
  );
}

/** The record's completion for the page header: `60% complete`. */
export function CompletionNote({ completion }: { readonly completion: Completion }) {
  return <IonNote>{`${percentText(completion)} complete`}</IonNote>;
}

/** Which form sections of a class are collapsed, and a way to change that. */
export interface CollapsedSections {
  /** The collapsed section IDs; `undefined` while the setting loads. */
  readonly collapsed: readonly string[] | undefined;
  /** Shows `ids` collapsed and stores that for the class. */
  readonly setCollapsed: (ids: readonly string[]) => void;
}

/**
 * The collapsed sections of `classId` from the `collapsedSections` setting. It is a preference: if
 * it cannot be read, every section shows open, and a failed store leaves the screen as the user
 * set it.
 */
export function useCollapsedSections(classId: string): CollapsedSections {
  const { repository } = useApp();
  // Kept with the class it was read for, so another class shows as loading until its own arrives.
  const [loaded, setLoaded] = useState<{ classId: string; ids: readonly string[] }>();
  useEffect(() => {
    let live = true;
    const keep = (ids: readonly string[]) => {
      if (live) setLoaded({ classId, ids });
    };
    repository.settings.collapsedSections(classId).then(keep, () => {
      keep([]);
    });
    return () => {
      live = false;
    };
  }, [repository, classId]);
  const setCollapsed = useCallback(
    (ids: readonly string[]) => {
      setLoaded({ classId, ids });
      repository.settings.setCollapsedSections(classId, ids).catch(() => undefined);
    },
    [repository, classId],
  );
  return { collapsed: loaded?.classId === classId ? loaded.ids : undefined, setCollapsed };
}
