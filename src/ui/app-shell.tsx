import {
  IonApp,
  IonIcon,
  IonItem,
  IonLabel,
  IonList,
  IonTab,
  IonTabBar,
  IonTabButton,
  IonTabs,
} from '@ionic/react';
import {
  ellipsisHorizontal,
  gitNetworkOutline,
  gridOutline,
  hardwareChipOutline,
  layersOutline,
} from 'ionicons/icons';
import { PlaceholderPage } from './placeholder-page.tsx';
import { spikeHref } from './spikes/spike-route.ts';
import { UpdateToast } from './update-toast.tsx';

/** One tab in the bottom tab bar. */
interface TabDefinition {
  /** Stable tab ID, also used by Ionic to match a button to its content. */
  id: string;
  label: string;
  /** Ionicons SVG data URL. */
  icon: string;
}

/** The tab bar, in display order. */
const TABS: readonly TabDefinition[] = [
  { id: 'hierarchy', label: 'Hierarchy', icon: layersOutline },
  { id: 'panels', label: 'Panels', icon: gridOutline },
  { id: 'devices', label: 'Devices', icon: hardwareChipOutline },
  { id: 'networks', label: 'Networks', icon: gitNetworkOutline },
  { id: 'more', label: 'More', icon: ellipsisHorizontal },
];

/**
 * The app shell: Ionic app root with a bottom tab bar and one empty page per tab.
 * Uses Ionic's router-less tabs; a router is added when drill-in navigation and deep links are
 * built. The More page links to the device checks (DECISIONS › Device checks in the installed
 * app), since the installed app has no address bar to type their route into.
 */
export function AppShell() {
  return (
    <IonApp>
      <IonTabs>
        {TABS.map((tab) => (
          <IonTab key={tab.id} tab={tab.id}>
            <PlaceholderPage title={tab.label}>
              {tab.id === 'more' && <DeviceChecksLink />}
            </PlaceholderPage>
          </IonTab>
        ))}
        <IonTabBar slot="bottom">
          {TABS.map((tab) => (
            <IonTabButton key={tab.id} tab={tab.id}>
              <IonIcon icon={tab.icon} aria-hidden="true" />
              <IonLabel>{tab.label}</IonLabel>
            </IonTabButton>
          ))}
        </IonTabBar>
      </IonTabs>
      <UpdateToast />
    </IonApp>
  );
}

/** The More page's entry to the device checks, for testing on phones. */
function DeviceChecksLink() {
  return (
    <IonList inset>
      <IonItem href={spikeHref()} detail>
        <IonLabel>
          <h2>Device checks</h2>
          <p>Test pages for phones: camera, media, storage</p>
        </IonLabel>
      </IonItem>
    </IonList>
  );
}
