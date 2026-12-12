import { IonContent, IonHeader, IonTitle, IonToolbar } from '@ionic/react';

/** Props for {@link PlaceholderPage}. */
export interface PlaceholderPageProps {
  /** Shown in the navigation bar. */
  title: string;
  /**
   * Called when the title bar is tapped (the More page uses it for the hidden device checks). On
   * the bar, not the title: Ionic's large title passes taps through to its toolbar.
   */
  onTitleTap?: () => void;
}

/**
 * An empty page with an iOS-style large title, used for each tab until its real screen is built.
 */
export function PlaceholderPage({ title, onTitleTap }: PlaceholderPageProps) {
  return (
    <div className="ion-page">
      <IonHeader>
        <IonToolbar onClick={onTitleTap}>
          <IonTitle>{title}</IonTitle>
        </IonToolbar>
      </IonHeader>
      <IonContent fullscreen>
        <IonHeader collapse="condense">
          <IonToolbar onClick={onTitleTap}>
            <IonTitle size="large">{title}</IonTitle>
          </IonToolbar>
        </IonHeader>
      </IonContent>
    </div>
  );
}
