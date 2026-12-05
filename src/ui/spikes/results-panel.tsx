import { IonButton, IonNote } from '@ionic/react';
import { useState } from 'react';
import { readEnvironment } from './environment.ts';

/** One measurement: flat values shown as a table row and copied as JSON. */
export type ResultRow = Record<string, string | number | boolean | null>;

/** Props for {@link ResultsPanel}. */
export interface ResultsPanelProps {
  /** Spike name, included in the copied results. */
  spike: string;
  rows: readonly ResultRow[];
  /** Extra details for the copied results, such as camera settings. */
  extra?: Record<string, unknown>;
  onClear: () => void;
}

/**
 * Shows a spike's measurements as a table and lets the tester copy or share them as JSON,
 * together with the device details, so the numbers can go straight into the write-up.
 */
export function ResultsPanel({ spike, rows, extra, onClear }: ResultsPanelProps) {
  const [status, setStatus] = useState('');
  const columns = [...new Set(rows.flatMap((row) => Object.keys(row)))];
  const json = (): string =>
    JSON.stringify({ spike, environment: readEnvironment(), ...extra, rows }, null, 2);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(json());
      setStatus('Copied.');
    } catch {
      setStatus('Copy failed; use Share or select the text below.');
    }
  };
  const share = async () => {
    try {
      await navigator.share({ title: `Spike: ${spike}`, text: json() });
    } catch {
      // Cancelled by the user, or unsupported: nothing to do.
    }
  };

  return (
    <section className="spike-results">
      <h2>Results ({rows.length})</h2>
      {rows.length > 0 && (
        <div className="spike-table">
          <table>
            <thead>
              <tr>
                {columns.map((column) => (
                  <th key={column}>{column}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, index) => (
                <tr key={index}>
                  {columns.map((column) => (
                    <td key={column}>{String(row[column] ?? '')}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <IonButton size="small" onClick={() => void copy()}>
        Copy results
      </IonButton>
      {'share' in navigator && (
        <IonButton size="small" fill="outline" onClick={() => void share()}>
          Share
        </IonButton>
      )}
      <IonButton size="small" fill="clear" color="danger" onClick={onClear}>
        Clear
      </IonButton>
      {status !== '' && <IonNote>{status}</IonNote>}
      <details>
        <summary>Results as text</summary>
        <pre>{json()}</pre>
      </details>
    </section>
  );
}
