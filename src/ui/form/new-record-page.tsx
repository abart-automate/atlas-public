/**
 * A new record (Phase 5 B8): a draft held in memory until Save (DECISIONS › Saving). Save is
 * refused while the draft has errors, which then show under their fields and stay up to date as
 * the user fixes them; warnings never block. A draft opened from a children field
 * (`?parent=&field=`) is saved into its parent's list in the same step. After a save the record's
 * own screen replaces this one, so Back returns to where the draft was started.
 *
 * @packageDocumentation
 */
import {
  IonBackButton,
  IonButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonTitle,
  IonToolbar,
} from '@ionic/react';
import { useCallback, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  applyFieldChange,
  recordCompletion,
  recordValues,
  splitRecordValues,
  type RecordValidation,
} from '../../domain/index.ts';
import type { Draft } from '../../persistence/record-repository.ts';
import { useApp } from '../app-context.tsx';
import { useCurrentTab } from '../current-tab.tsx';
import { useProject } from '../projects/project-context.tsx';
import { childParentOf, recordPath, tabPath } from '../routes.ts';
import { useLoad } from '../use-load.ts';
import { CompletionNote } from './form-sections.tsx';
import { FormBody, readFormSetup, type FormSetup } from './form-body.tsx';
import { NO_ISSUES } from './form-fields.ts';

/** The new-record screen of the route's class. */
export function NewRecordPage() {
  const { repository } = useApp();
  const project = useProject();
  const tab = useCurrentTab();
  const { classId = '' } = useParams();
  const read = useCallback(
    () => readFormSetup(repository, project.id, classId),
    [repository, project.id, classId],
  );
  const setup = useLoad(read);
  return (
    <div className="ion-page">
      {setup.state === 'ready' ? (
        <DraftForm setup={setup.value} />
      ) : (
        <>
          <IonHeader>
            <IonToolbar>
              <IonButtons slot="start">
                <IonBackButton defaultHref={tabPath(project.id, tab)} />
              </IonButtons>
            </IonToolbar>
          </IonHeader>
          <IonContent>
            {setup.state === 'failed' && (
              <p role="alert" className="ion-padding">
                {`Could not start a new record: ${String(setup.error)}`}
              </p>
            )}
          </IonContent>
        </>
      )}
    </div>
  );
}

/** The draft of a class whose setup is read. */
function DraftForm({ setup }: { readonly setup: FormSetup }) {
  const { repository } = useApp();
  const project = useProject();
  const tab = useCurrentTab();
  const navigate = useNavigate();
  const { search } = useLocation();
  const { definition, unit } = setup;
  const [draft] = useState<Draft>(() => repository.newDraft(project.id, definition.id));
  const [values, setValues] = useState(() => recordValues(draft));
  const [issues, setIssues] = useState<RecordValidation>(NO_ISSUES);
  const [saving, setSaving] = useState(false);
  // Once a save is refused, every change is checked again, so fixed errors go away.
  const refused = useRef(false);
  // The values as last changed, for a Save tapped before the screen re-rendered.
  const latest = useRef(values);
  const checks = useRef(0);

  const draftOf = (shown: Readonly<Record<string, unknown>>): Draft => ({
    ...draft,
    ...splitRecordValues(shown),
  });

  const onChange = (path: string, value: unknown) => {
    const next = applyFieldChange(definition.fields, latest.current, path, value).values;
    latest.current = next;
    setValues(next);
    if (!refused.current) return;
    const ticket = ++checks.current;
    void repository.checkDraft(draftOf(next)).then((checked) => {
      if (ticket === checks.current) setIssues(checked);
    });
  };

  const save = async () => {
    setSaving(true);
    const parent = childParentOf(search);
    const toSave = draftOf(latest.current);
    try {
      const saved =
        parent === undefined
          ? await repository.save(toSave)
          : await repository.saveChild(toSave, parent);
      if (saved.ok) {
        void navigate(recordPath(project.id, tab, draft.id), { replace: true });
        return;
      }
      refused.current = true;
      ++checks.current;
      setIssues({ errors: saved.errors, warnings: saved.warnings });
    } catch (error: unknown) {
      setIssues({
        errors: [{ path: '', message: `Could not save: ${String(error)}` }],
        warnings: [],
      });
    } finally {
      setSaving(false);
    }
  };

  const completion = recordCompletion(definition, values);
  return (
    <>
      <IonHeader>
        <IonToolbar>
          <IonButtons slot="start">
            <IonBackButton defaultHref={tabPath(project.id, tab)} text="Cancel" />
          </IonButtons>
          <IonTitle>{`New ${definition.label}`}</IonTitle>
          <IonButtons slot="end">
            <IonButton strong disabled={saving} onClick={() => void save()}>
              Save
            </IonButton>
          </IonButtons>
        </IonToolbar>
        <IonToolbar>
          <IonTitle size="small">
            <CompletionNote completion={completion} />
          </IonTitle>
        </IonToolbar>
      </IonHeader>
      <IonContent>
        <FormBody
          definition={definition}
          completion={completion}
          fields={{ values, issues, onChange, recordId: draft.id, draft: true, defaultUnit: unit }}
        />
      </IonContent>
    </>
  );
}
