import {
  IonApp,
  IonButtons,
  IonContent,
  IonHeader,
  IonItem,
  IonLabel,
  IonList,
  IonTitle,
  IonToolbar,
} from '@ionic/react';
import { Suspense } from 'react';
import { UpdateToast } from '../update-toast.tsx';
import { SPIKES } from './registry.ts';
import { spikeHref } from './spike-route.ts';
import './spikes.css';

/**
 * A hash that is not a spike route, so it returns to the app. The installed app has no address
 * bar, so the list needs this link to leave the checks.
 */
const APP_HREF = '#/';

/** Props for {@link SpikeHost}. */
export interface SpikeHostProps {
  /** Spike to show, or `''` for the list. */
  name: string;
}

/**
 * Renders a device spike, or the list of spikes, in place of the app shell. Spikes are test
 * pages for real phones; the app does not link to them (the installed app reaches them by
 * tapping the More title five times, see `hidden-entry.ts`). The update toast is shown here too, so a
 * phone opened straight on a spike still offers a newly deployed version.
 */
export function SpikeHost({ name }: SpikeHostProps) {
  const spike = SPIKES.find((candidate) => candidate.name === name);
  const title = name === '' ? 'Device spikes' : (spike?.title ?? 'Unknown spike');
  return (
    <IonApp>
      <div className="ion-page">
        <IonHeader>
          <IonToolbar>
            <IonButtons slot="start">
              {name === '' ? (
                <a className="spike-back" href={APP_HREF}>
                  ‹ App
                </a>
              ) : (
                <a className="spike-back" href={spikeHref()}>
                  ‹ Spikes
                </a>
              )}
            </IonButtons>
            <IonTitle>{title}</IonTitle>
          </IonToolbar>
        </IonHeader>
        <IonContent className="ion-padding">
          {name === '' ? (
            <IonList inset>
              {SPIKES.map((entry) => (
                <IonItem key={entry.name} href={spikeHref(entry.name)} detail>
                  <IonLabel>
                    <h2>{entry.title}</h2>
                    <p>{entry.summary}</p>
                  </IonLabel>
                </IonItem>
              ))}
            </IonList>
          ) : spike === undefined ? (
            <p>
              No spike is called “{name}”. <a href={spikeHref()}>See all spikes</a>.
            </p>
          ) : (
            <Suspense fallback={<p>Loading…</p>}>
              <spike.Page />
            </Suspense>
          )}
        </IonContent>
      </div>
      <UpdateToast />
    </IonApp>
  );
}
