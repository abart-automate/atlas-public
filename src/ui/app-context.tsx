/**
 * The app's services (Phase 5 A2): the database, the session and the repository, opened once at
 * start and shared with every screen through a React context. Screens call {@link useApp}; they
 * never open a database themselves.
 *
 * @packageDocumentation
 */
import { IonButton, IonContent, IonHeader, IonTitle, IonToolbar } from '@ionic/react';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { CLASSES, MIGRATIONS } from '../domain/index.ts';
import { AtlasDatabase } from '../persistence/database.ts';
import { RecordRepository } from '../persistence/record-repository.ts';
import { loadSession, type Session } from '../persistence/session.ts';

/** What every screen works with. */
export interface AppServices {
  readonly db: AtlasDatabase;
  readonly session: Session;
  readonly repository: RecordRepository;
}

const AppContext = createContext<AppServices | undefined>(undefined);

/** The app's services. Only inside {@link AppProvider}. */
export function useApp(): AppServices {
  const services = useContext(AppContext);
  if (services === undefined) throw new Error('useApp is used outside AppProvider');
  return services;
}

/** The repository over `db` for `session`, with the shipped classes and migrations. */
export function repositoryFor(db: AtlasDatabase, session: Session): RecordRepository {
  return new RecordRepository({ db, session, classes: CLASSES, migrations: MIGRATIONS });
}

/**
 * Opens the app's database (running any upgrades), loads the session (making the device ID on
 * first use) and builds the repository.
 */
export async function openApp(db: AtlasDatabase = new AtlasDatabase()): Promise<AppServices> {
  await db.open();
  const session = await loadSession(db);
  return { db, session, repository: repositoryFor(db, session) };
}

/** Props of {@link AppProvider}. */
export interface AppProviderProps {
  /** Opens the services; {@link openApp} in the app, a test database in tests. */
  readonly open: () => Promise<AppServices>;
  readonly children: ReactNode;
}

type Opening =
  | { readonly state: 'opening' }
  | { readonly state: 'ready'; readonly services: AppServices }
  | { readonly state: 'failed'; readonly error: unknown };

/**
 * Opens the services once and renders `children` with them. While opening it shows nothing (it
 * takes a moment); if opening fails it shows {@link OpenFailed}.
 */
export function AppProvider({ open, children }: AppProviderProps) {
  const [opening, setOpening] = useState<Opening>({ state: 'opening' });
  useEffect(() => {
    let current = true;
    open().then(
      (services) => {
        if (current) setOpening({ state: 'ready', services });
      },
      (error: unknown) => {
        if (current) setOpening({ state: 'failed', error });
      },
    );
    return () => {
      current = false;
    };
  }, [open]);
  if (opening.state === 'opening') return null;
  if (opening.state === 'failed') return <OpenFailed error={opening.error} />;
  return <AppContext.Provider value={opening.services}>{children}</AppContext.Provider>;
}

/** What to tell the user when the database cannot be opened, in plain words. */
export function openFailureMessage(error: unknown): string {
  const name = error instanceof Error ? error.name : '';
  // Dexie wraps the browser's error as `inner` (OpenFailedError around a VersionError).
  const wrapped: unknown =
    error instanceof Error ? ((error as { inner?: unknown }).inner ?? error.cause) : undefined;
  const inner = wrapped instanceof Error ? wrapped.name : undefined;
  if (name === 'VersionError' || inner === 'VersionError') {
    return 'The data on this phone was saved by a newer version of Controls Atlas. Close the app and open it again to update it.';
  }
  if (name === 'MissingAPIError' || name === 'InvalidStateError') {
    return 'This browser does not let Controls Atlas store data here (for example in a private window). Open it from the Home Screen or in a normal window.';
  }
  const detail = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  return `Controls Atlas could not open its data on this phone (${detail}). Close the app and open it again; nothing has been deleted.`;
}

/** The page shown when the database cannot be opened. */
function OpenFailed({ error }: { readonly error: unknown }) {
  return (
    <div className="ion-page">
      <IonHeader>
        <IonToolbar>
          <IonTitle>Cannot open data</IonTitle>
        </IonToolbar>
      </IonHeader>
      <IonContent className="ion-padding">
        <p role="alert">{openFailureMessage(error)}</p>
        <IonButton
          onClick={() => {
            window.location.reload();
          }}
        >
          Try again
        </IonButton>
      </IonContent>
    </div>
  );
}
