/**
 * Spike C7, user-name autofill: the first-run "Your name" field uses `autocomplete="name"`;
 * this checks that iOS and Android offer the name from the owner's contact card. It tests a
 * plain input and Ionic's input, which the app will use. Results record how the value arrived
 * (typed, or filled at once) and its length, never the name itself.
 *
 * @packageDocumentation
 */
import { IonButton, IonInput, IonNote } from '@ionic/react';
import { useRef, useState, type SyntheticEvent } from 'react';
import { ResultsPanel, type ResultRow } from './results-panel.tsx';

/** Whether the browser has marked `element` as autofilled. */
function isAutofilled(element: HTMLInputElement): boolean {
  for (const selector of [':autofill', ':-webkit-autofill']) {
    try {
      if (element.matches(selector)) return true;
    } catch {
      // Selector not supported in this browser.
    }
  }
  return false;
}

/** Props for {@link NameField}. */
interface NameFieldProps {
  variant: 'plain input' | 'IonInput';
  onRow: (row: ResultRow) => void;
}

/** A name field that reports each change: its input type, size and timing. */
function NameField({ variant, onRow }: NameFieldProps) {
  const focusedAt = useRef(0);
  const previousLength = useRef(0);

  const onInput = (event: SyntheticEvent<HTMLDivElement, InputEvent>) => {
    const target = event.target;
    if (!(target instanceof HTMLInputElement)) return;
    const length = target.value.length;
    onRow({
      field: variant,
      inputType: event.nativeEvent.inputType || '(none)',
      added: length - previousLength.current,
      length,
      words: target.value.trim() === '' ? 0 : target.value.trim().split(/\s+/).length,
      autofillMark: isAutofilled(target),
      msSinceFocus: focusedAt.current ? Math.round(performance.now() - focusedAt.current) : null,
    });
    previousLength.current = length;
  };

  return (
    <div
      onInput={onInput}
      onFocus={() => {
        focusedAt.current = performance.now();
      }}
    >
      {variant === 'plain input' ? (
        <label>
          Your name (plain input){' '}
          <input type="text" name="name" autoComplete="name" autoCapitalize="words" />
        </label>
      ) : (
        <IonInput
          label="Your name (IonInput)"
          labelPlacement="stacked"
          name="name"
          autocomplete="name"
          autocapitalize="words"
        />
      )}
    </div>
  );
}

/** The user-name-autofill spike page. */
export default function UserNameAutofillSpike() {
  const [rows, setRows] = useState<ResultRow[]>([]);
  const [deviceId] = useState(() => crypto.randomUUID());
  const add = (row: ResultRow) => {
    setRows((previous) => [...previous, row]);
  };

  return (
    <>
      <section className="spike-section">
        <p>
          Tap each field. Note whether the keyboard offers your name from your contact card, and
          accept it if so. Then submit. Only lengths and input types are recorded, not the name.
        </p>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            add({ field: 'form', inputType: 'submit' });
          }}
        >
          <NameField variant="plain input" onRow={add} />
          <NameField variant="IonInput" onRow={add} />
          <IonButton type="submit">Submit</IonButton>
        </form>
        <IonNote>Generated device ID (example, not stored): {deviceId}</IonNote>
      </section>
      <ResultsPanel
        spike="user-name-autofill"
        rows={rows}
        onClear={() => {
          setRows([]);
        }}
      />
    </>
  );
}
