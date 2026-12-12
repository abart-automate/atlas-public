import { IonContent, IonHeader, IonTitle, IonToolbar } from '@ionic/react';
import type { ReactNode } from 'react';

/** Props for {@link PlaceholderPage}. */
export interface PlaceholderPageProps {
  /** Shown in the navigation bar. */
  title: string;
  /** Shown under the large title (the More page lists the device checks here). */
  children?: ReactNode;
}

/**
 * An empty page with an iOS-style large title, used for each tab until its real screen is built.
 */
export function PlaceholderPage({ title, children }: PlaceholderPageProps) {
  return (
    <div className="ion-page">
      <IonHeader>
        <IonToolbar>
          <IonTitle>{title}</IonTitle>
        </IonToolbar>
      </IonHeader>
      <IonContent fullscreen>
        <IonHeader collapse="condense">
          <IonToolbar>
            <IonTitle size="large">{title}</IonTitle>
          </IonToolbar>
        </IonHeader>
        {children}
      </IonContent>
    </div>
  );
}
