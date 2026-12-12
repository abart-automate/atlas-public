/**
 * Zoom buttons and a torch switch for the in-app camera on the device check page (Phase 3 D5).
 * Only what the camera offers is shown. The product's camera screen arrives in Phase 5.
 *
 * @packageDocumentation
 */
import { IonButton } from '@ionic/react';
import { useState } from 'react';
import type { CameraControls } from '../media/camera-controls.ts';
import { errorText } from './spike-utils.ts';

/** Props for {@link CameraControlBar}. */
export interface CameraControlBarProps {
  readonly controls: CameraControls;
  /** Reports a control the camera refused. */
  readonly onError: (message: string) => void;
}

/** The zoom steps and torch switch of one running camera. */
export function CameraControlBar({ controls, onError }: CameraControlBarProps) {
  const [zoom, setZoom] = useState(controls.zoom);
  const [torch, setTorch] = useState(false);

  const zoomTo = (level: number) => {
    controls
      .setZoom(level)
      .then(setZoom)
      .catch((error: unknown) => {
        onError(`Zoom failed: ${errorText(error)}`);
      });
  };

  const toggleTorch = () => {
    const on = !torch;
    controls
      .setTorch(on)
      .then(() => {
        setTorch(on);
      })
      .catch((error: unknown) => {
        onError(`Torch failed: ${errorText(error)}`);
      });
  };

  if (controls.steps.length === 0 && !controls.offers.torch) return null;
  return (
    <div className="camera-controls" aria-label="Camera controls">
      {controls.steps.map((step) => (
        <IonButton
          key={step}
          size="small"
          fill={step === zoom ? 'solid' : 'outline'}
          onClick={() => {
            zoomTo(step);
          }}
        >
          {`${String(step)}×`}
        </IonButton>
      ))}
      {controls.offers.torch && (
        <IonButton size="small" fill={torch ? 'solid' : 'outline'} onClick={toggleTorch}>
          {torch ? 'Torch on' : 'Torch off'}
        </IonButton>
      )}
    </div>
  );
}
