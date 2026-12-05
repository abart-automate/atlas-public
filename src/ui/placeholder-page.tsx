import { IonContent, IonHeader, IonTitle, IonToolbar } from '@ionic/react';

/** Props for {@link PlaceholderPage}. */
export interface PlaceholderPageProps {
  /** Shown in the navigation bar. */
  title: string;
}

/**
 * An empty page with an iOS-style large title, used for each tab until its real screen is built
 * in Phase 5.
 */
export function PlaceholderPage({ title }: PlaceholderPageProps) {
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
      </IonContent>
    </div>
  );
}
