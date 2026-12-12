/**
 * Phase 2 device check (E3): the persistence layer on the phone's real IndexedDB. Part one runs
 * create, edit, undo, delete and derived-store checks; after the tester closes and relaunches the
 * app offline, part two checks that everything survived. Uses its own database; the app's data is
 * never touched.
 *
 * @packageDocumentation
 */
import { IonButton, IonNote } from '@ionic/react';
import { useState } from 'react';
import { clearCheck, runPartOne, runPartTwo, type CheckState } from './persistence-check.ts';
import { ResultsPanel, type ResultRow } from './results-panel.tsx';
import { errorText } from './spike-utils.ts';

/** Where part one's state waits for part two, across the restart. */
const STATE_KEY = 'controls-atlas-device-check';

function storedState(): CheckState | undefined {
  const text = localStorage.getItem(STATE_KEY);
  if (text === null) return undefined;
  try {
    return JSON.parse(text) as CheckState;
  } catch {
    return undefined;
  }
}

/** The persistence device-check page. */
export default function PersistenceCheck() {
  const [rows, setRows] = useState<ResultRow[]>([]);
  const [state, setState] = useState(storedState);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');

  const act = async (label: string, action: () => Promise<void>) => {
    setBusy(true);
    setStatus(`${label}…`);
    try {
      await action();
      setStatus(`${label}: done.`);
    } catch (error) {
      setStatus(`${label} failed: ${errorText(error)}`);
    } finally {
      setBusy(false);
    }
  };

  const partOne = () =>
    act('Part 1', async () => {
      const result = await runPartOne();
      setRows((previous) => [...previous, ...result.rows]);
      if (result.state === undefined) {
        localStorage.removeItem(STATE_KEY);
        setState(undefined);
      } else {
        localStorage.setItem(STATE_KEY, JSON.stringify(result.state));
        setState(result.state);
      }
    });
  const partTwo = (saved: CheckState) =>
    act('Part 2', async () => {
      const result = await runPartTwo(saved);
      setRows((previous) => [...previous, ...result]);
    });
  const clear = () =>
    act('Clear', async () => {
      await clearCheck();
      localStorage.removeItem(STATE_KEY);
      setState(undefined);
      setRows([]);
    });

  return (
    <>
      <section className="spike-section">
        <ol>
          <li>Install the app, open it once online, then turn on airplane mode.</li>
          <li>Run part 1. Every row should say ok: true.</li>
          <li>Close the app fully (swipe it away), reopen it, and come back to this page.</li>
          <li>Run part 2, then copy or share the results for the write-up.</li>
        </ol>
        <IonButton disabled={busy} onClick={() => void partOne()}>
          Run part 1
        </IonButton>
        <IonButton
          disabled={busy || state === undefined}
          onClick={() => state && void partTwo(state)}
        >
          Run part 2 (after relaunch)
        </IonButton>
        <IonButton disabled={busy} fill="outline" onClick={() => void clear()}>
          Clear check data
        </IonButton>
        <IonNote>
          {state === undefined
            ? 'Part 1 not run yet.'
            : `Part 1 left ${String(state.live)} live records.`}{' '}
          {status}
        </IonNote>
      </section>
      <ResultsPanel
        spike="persistence"
        rows={rows}
        onClear={() => {
          setRows([]);
        }}
      />
    </>
  );
}
