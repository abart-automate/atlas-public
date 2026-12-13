/**
 * What the new-record and record screens share (Phase 5 B8): the class's effective definition and
 * the project's length unit, read once per screen, and the form's body (issues about the whole
 * record, then the sections).
 *
 * @packageDocumentation
 */
import {
  projectLengthUnit,
  recordValues,
  type ClassDefinition,
  type RecordCompletion,
} from '../../domain/index.ts';
import type { RecordRepository } from '../../persistence/record-repository.ts';
import { FieldIssues } from '../fields/simple-fields.tsx';
import { formFieldProps, recordMessages, type FormFields } from './form-fields.ts';
import { FormSections, useCollapsedSections } from './form-sections.tsx';

/** What a form of one class is built with. */
export interface FormSetup {
  /** The class's effective definition: custom fields added, required overrides applied. */
  readonly definition: ClassDefinition;
  /** The project's length unit. */
  readonly unit: string;
}

/** Reads the setup of a form of `classId` in `projectId`. */
export async function readFormSetup(
  repository: RecordRepository,
  projectId: string,
  classId: string,
): Promise<FormSetup> {
  const [{ definition }, project] = await Promise.all([
    repository.settings.effectiveDefinition(classId),
    repository.get(projectId),
  ]);
  return {
    definition,
    unit: projectLengthUnit(project === undefined ? {} : recordValues(project)),
  };
}

/** Props of {@link FormBody}. */
export interface FormBodyProps {
  readonly definition: ClassDefinition;
  readonly completion: RecordCompletion;
  readonly fields: FormFields;
}

/**
 * The form: issues about the record as a whole, then its sections. The sections wait for the
 * collapsed setting, so they never open and then snap shut.
 */
export function FormBody({ definition, completion, fields }: FormBodyProps) {
  const { collapsed, setCollapsed } = useCollapsedSections(definition.id);
  const { errors, warnings } = recordMessages(fields.issues);
  return (
    <>
      <FieldIssues errors={errors} warnings={warnings} />
      {collapsed !== undefined && (
        <FormSections
          definition={definition}
          data={fields.values}
          completion={completion}
          fieldProps={formFieldProps(fields)}
          collapsed={collapsed}
          onCollapsedChange={setCollapsed}
        />
      )}
    </>
  );
}
