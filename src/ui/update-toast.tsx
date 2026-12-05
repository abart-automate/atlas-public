import { IonToast } from '@ionic/react';
import { useSyncExternalStore } from 'react';
import { updatePrompt } from '../pwa/index.ts';

/**
 * The "Update available" toast. Shown when a new version is waiting and no edit is in progress;
 * "Reload" switches to it, "Later" leaves it to install on the next launch.
 */
export function UpdateToast() {
  const isOpen = useSyncExternalStore(updatePrompt.subscribe, updatePrompt.isVisible);
  return (
    <IonToast
      isOpen={isOpen}
      message="Update available"
      position="top"
      buttons={[
        {
          text: 'Reload',
          handler: () => {
            void updatePrompt.accept();
          },
        },
        { text: 'Later', role: 'cancel' },
      ]}
      onDidDismiss={(event) => {
        // The user closed it ("Later", swipe): keep it hidden until the next update. "Reload" and
        // closes caused by an edit starting carry no role.
        if (event.detail.role !== undefined) updatePrompt.dismiss();
      }}
    />
  );
}
