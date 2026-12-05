/** Where a spike ran, attached to its results so each write-up can name the device. */
export interface SpikeEnvironment {
  userAgent: string;
  /** CSS pixels, as the browser reports them. */
  screen: string;
  devicePixelRatio: number;
  /** Whether the app runs installed (Home Screen / installed app) rather than in a tab. */
  standalone: boolean;
  /** When the results were copied, ISO 8601. */
  at: string;
}

/** Reads the current device and browser details. */
export function readEnvironment(): SpikeEnvironment {
  // iOS Safari reports Home Screen apps through a non-standard flag.
  const iosStandalone = (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return {
    userAgent: navigator.userAgent,
    screen: `${String(screen.width)}x${String(screen.height)}`,
    devicePixelRatio: window.devicePixelRatio,
    standalone: iosStandalone || window.matchMedia('(display-mode: standalone)').matches,
    at: new Date().toISOString(),
  };
}
