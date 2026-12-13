/**
 * First run (Phase 5 A3): no browser API gives the phone owner's name, so the app asks once
 * (`autocomplete="name"` lets the phone offer it). Every change is stamped with it. Until a name is
 * stored, this page stands in for the whole app. Storage persistence is asked for at start
 * (`main.tsx`) and the device ID is made when the session first loads.
 *
 * @packageDocumentation
 */
import {
  IonButton,
  IonContent,
  IonHeader,
  IonInput,
  IonItem,
  IonList,
  IonNote,
  IonTitle,
  IonToolbar,
} from '@ionic/react';
import { useState, type ReactNode, type SyntheticEvent } from 'react';
import { useApp } from './app-context.tsx';

/** Renders `children` once the user has a name; asks for it first. */
export function FirstRunGate({ children }: { readonly children: ReactNode }) {
  const { session } = useApp();
  return session.userName === '' ? <FirstRunPage /> : children;
}

/** Asks for the user's name. */
function FirstRunPage() {
  const { setUserName } = useApp();
  const [name, setName] = useState('');
  const [failure, setFailure] = useState('');
  const [saving, setSaving] = useState(false);
  const blank = name.trim() === '';

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    if (blank || saving) return;
    setSaving(true);
    setUserName(name).catch((error: unknown) => {
      setFailure(error instanceof Error ? error.message : String(error));
      setSaving(false);
    });
  };

  return (
    <div className="ion-page">
      <IonHeader>
        <IonToolbar>
          <IonTitle>Welcome</IonTitle>
        </IonToolbar>
      </IonHeader>
      <IonContent fullscreen>
        <IonHeader collapse="condense">
          <IonToolbar>
            <IonTitle size="large">Welcome</IonTitle>
          </IonToolbar>
        </IonHeader>
        <form onSubmit={submit}>
          <IonList inset>
            <IonItem>
              <IonInput
                label="Your name"
                labelPlacement="stacked"
                autocomplete="name"
                autocapitalize="words"
                enterkeyhint="done"
                required
                value={name}
                onIonInput={(event) => {
                  setName(event.detail.value ?? '');
                }}
              />
            </IonItem>
          </IonList>
          <IonNote className="ion-padding-horizontal" color="medium">
            <p>
              Every change you make is stamped with your name, so the team can see who recorded what
              when exports are combined. It stays on this phone and can be changed later in
              Settings.
            </p>
          </IonNote>
          {failure !== '' && (
            <p role="alert" className="ion-padding-horizontal">
              {failure}
            </p>
          )}
          <div className="ion-padding">
            <IonButton type="submit" expand="block" disabled={blank || saving}>
              Continue
            </IonButton>
          </div>
        </form>
      </IonContent>
    </div>
  );
}
