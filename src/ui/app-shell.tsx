import {
  IonApp,
  IonBackButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonIcon,
  IonItem,
  IonLabel,
  IonList,
  IonRouterOutlet,
  IonTabBar,
  IonTabButton,
  IonTabs,
  IonTitle,
  IonToolbar,
} from '@ionic/react';
import { IonReactHashRouter } from '@ionic/react-router';
import {
  ellipsisHorizontal,
  gitNetworkOutline,
  gridOutline,
  hardwareChipOutline,
  layersOutline,
} from 'ionicons/icons';
import { Route, useParams } from 'react-router-dom';
import { AppProvider, type AppServices } from './app-context.tsx';
import { FirstRunGate } from './first-run.tsx';
import { PlaceholderPage } from './placeholder-page.tsx';
import { Redirect } from './redirect.tsx';
import { ProjectButton, ProjectGate, StartRedirect } from './projects/project-context.tsx';
import { ProjectsPage } from './projects/projects-page.tsx';
import { FIRST_TAB, projectsPath, TAB_ROUTES, tabPath, type TabId } from './routes.ts';
import { spikeHref } from './spikes/spike-route.ts';
import { UpdateToast } from './update-toast.tsx';

/** One tab in the bottom tab bar. */
interface TabDefinition {
  readonly id: TabId;
  readonly label: string;
  /** Ionicons SVG data URL. */
  readonly icon: string;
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
 * The app shell: the hash router, the project list, and a project's tabs. Every screen of a
 * project sits under one tab (`routes.ts`), so each tab keeps its own stack and the iOS back swipe.
 * The screens get the app's services from `open` (DECISIONS › Phase 5 planning, A2).
 */
export function AppShell({ open }: { readonly open: () => Promise<AppServices> }) {
  return (
    <IonApp>
      <AppProvider open={open}>
        <FirstRunGate>
          <IonReactHashRouter>
            <IonRouterOutlet>
              <Route path={projectsPath()} element={<ProjectsPage />} />
              <Route
                path="/p/:projectId/*"
                element={
                  <ProjectGate>
                    <ProjectTabs />
                  </ProjectGate>
                }
              />
              <Route path="*" element={<StartRedirect />} />
            </IonRouterOutlet>
          </IonReactHashRouter>
        </FirstRunGate>
      </AppProvider>
      <UpdateToast />
    </IonApp>
  );
}

/** A project's tab bar and the stack of each tab. */
function ProjectTabs() {
  const { projectId = '' } = useParams();
  return (
    <IonTabs>
      <IonRouterOutlet>
        {TABS.flatMap((tab) => [
          <Route
            key={tab.id}
            path={tab.id}
            element={
              <PlaceholderPage title={tab.label} start={<ProjectButton />}>
                {tab.id === 'more' && <DeviceChecksLink />}
              </PlaceholderPage>
            }
          />,
          ...Object.entries(TAB_ROUTES)
            .filter(([kind]) => kind !== 'root')
            .map(([kind, pattern]) => (
              <Route
                key={`${tab.id}/${kind}`}
                path={`${tab.id}/${pattern}`}
                element={<DrillInPlaceholder kind={kind} back={tabPath(projectId, tab.id)} />}
              />
            )),
        ])}
        <Route index element={<Redirect to={tabPath(projectId, FIRST_TAB)} />} />
      </IonRouterOutlet>
      <IonTabBar slot="bottom">
        {TABS.map((tab) => (
          <IonTabButton key={tab.id} tab={tab.id} href={tabPath(projectId, tab.id)}>
            <IonIcon icon={tab.icon} aria-hidden="true" />
            <IonLabel>{tab.label}</IonLabel>
          </IonTabButton>
        ))}
      </IonTabBar>
    </IonTabs>
  );
}

/** A drill-in screen until it is built: says which route it is, with a back button. */
function DrillInPlaceholder({ kind, back }: { readonly kind: string; readonly back: string }) {
  const params = useParams();
  const id = params['recordId'] ?? params['classId'] ?? params['itemId'] ?? '';
  return (
    <div className="ion-page">
      <IonHeader>
        <IonToolbar>
          <IonButtons slot="start">
            <IonBackButton defaultHref={back} />
          </IonButtons>
          <IonTitle>{`${kind} ${id}`}</IonTitle>
        </IonToolbar>
      </IonHeader>
      <IonContent />
    </div>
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
