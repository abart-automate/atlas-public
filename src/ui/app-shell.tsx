import {
  IonApp,
  IonBackButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonIcon,
  IonLabel,
  IonRouterOutlet,
  IonTabBar,
  IonTabButton,
  IonTabs,
  IonTitle,
  IonToolbar,
} from '@ionic/react';
import { IonReactHashRouter } from '@ionic/react-router';
import { Route, useParams } from 'react-router-dom';
import { CurrentTab } from './current-tab.tsx';
import { AppProvider, type AppServices } from './app-context.tsx';
import { FirstRunGate } from './first-run.tsx';
import { NewRecordPage } from './form/new-record-page.tsx';
import { RecordPage } from './form/record-page.tsx';
import { PlaceholderPage } from './placeholder-page.tsx';
import { Redirect } from './redirect.tsx';
import { ProjectButton, ProjectGate, StartRedirect } from './projects/project-context.tsx';
import { ProjectsPage } from './projects/projects-page.tsx';
import { AreaContentsPage } from './hierarchy/area-contents-page.tsx';
import { HierarchyPage } from './hierarchy/hierarchy-page.tsx';
import { ClassListPage } from './lists/class-list-page.tsx';
import { MorePage } from './more-page.tsx';
import { APP_TABS } from './navigation.ts';
import { FIRST_TAB, MORE_TAB, projectsPath, TAB_ROUTES, tabPath } from './routes.ts';
import { UpdateToast } from './update-toast.tsx';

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
        {APP_TABS.flatMap((tab) => [
          <Route
            key={tab.id}
            path={tab.id}
            element={
              <CurrentTab tab={tab.id}>
                {tab.id === MORE_TAB ? (
                  <MorePage />
                ) : tab.id === FIRST_TAB ? (
                  <HierarchyPage />
                ) : tab.classId === undefined ? (
                  <PlaceholderPage title={tab.label} start={<ProjectButton />} />
                ) : (
                  <ClassListPage classId={tab.classId} root />
                )}
              </CurrentTab>
            }
          />,
          ...Object.entries(TAB_ROUTES)
            .filter(([kind]) => kind !== 'root')
            .map(([kind, pattern]) => (
              <Route
                key={`${tab.id}/${kind}`}
                path={`${tab.id}/${pattern}`}
                element={
                  <CurrentTab tab={tab.id}>
                    {kind === 'contents' ? (
                      <AreaContentsPage />
                    ) : kind === 'record' ? (
                      <RecordPage />
                    ) : kind === 'list' ? (
                      <ClassListPage />
                    ) : kind === 'newRecord' ? (
                      <NewRecordPage />
                    ) : (
                      <DrillInPlaceholder kind={kind} back={tabPath(projectId, tab.id)} />
                    )}
                  </CurrentTab>
                }
              />
            )),
        ])}
        <Route index element={<Redirect to={tabPath(projectId, FIRST_TAB)} />} />
      </IonRouterOutlet>
      <IonTabBar slot="bottom">
        {APP_TABS.map((tab) => (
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
