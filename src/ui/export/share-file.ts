/**
 * Handing a file to the user: the system share sheet where it takes files (iOS: Files, AirDrop,
 * Mail), else a download. Spike C6 showed the share sheet takes 500 MB export parts on an iPhone.
 *
 * @packageDocumentation
 */

/** How a file left the app. */
export type ShareResult = 'shared' | 'downloaded' | 'cancelled';

/** Downloads `blob` as a file named `name` through a temporary link. */
export function download(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 60_000);
}

/** Shares `file` through the system share sheet; falls back to a download where it cannot. */
export async function shareOrDownload(file: File): Promise<ShareResult> {
  // canShare is typed as always present, but Firefox desktop lacks it.
  if ('canShare' in navigator && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: file.name });
      return 'shared';
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return 'cancelled';
      throw error;
    }
  }
  download(file, file.name);
  return 'downloaded';
}
