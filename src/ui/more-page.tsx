/**
 * The More tab's page (Phase 5 A5): the classes without a tab of their own (from the domain's
 * navigation table), then the app's own pages, then the device checks for testing on phones
 * (DECISIONS › Device checks in the installed app). Export, Import and Settings join as they are
 * built; F2 settles the final layout.
 *
 * @packageDocumentation
 */
import { IonIcon, IonItem, IonLabel, IonList, IonListHeader } from '@ionic/react';
import { constructOutline, folderOpenOutline } from 'ionicons/icons';
import { MORE_CLASSES } from './navigation.ts';
import { PlaceholderPage } from './placeholder-page.tsx';
import { ProjectButton, useProject } from './projects/project-context.tsx';
import { listPath, MORE_TAB, projectsPath } from './routes.ts';
import { spikeHref } from './spikes/spike-route.ts';

/** The More page. */
export function MorePage() {
  const project = useProject();
  return (
    <PlaceholderPage title="More" start={<ProjectButton />}>
      <IonList inset>
        {MORE_CLASSES.map((entry) => (
          <IonItem
            key={entry.classId}
            routerLink={listPath(project.id, MORE_TAB, entry.classId)}
            detail
          >
            <IonIcon slot="start" icon={entry.image} aria-hidden="true" />
            <IonLabel>{entry.label}</IonLabel>
          </IonItem>
        ))}
      </IonList>
      <IonList inset>
        <IonItem routerLink={projectsPath()} routerDirection="back" detail>
          <IonIcon slot="start" icon={folderOpenOutline} aria-hidden="true" />
          <IonLabel>Projects</IonLabel>
        </IonItem>
      </IonList>
      <IonList inset>
        <IonListHeader>
          <IonLabel>Testing</IonLabel>
        </IonListHeader>
        <IonItem href={spikeHref()} detail>
          <IonIcon slot="start" icon={constructOutline} aria-hidden="true" />
          <IonLabel>
            <h2>Device checks</h2>
            <p>Test pages for phones: camera, media, storage</p>
          </IonLabel>
        </IonItem>
      </IonList>
    </PlaceholderPage>
  );
}
