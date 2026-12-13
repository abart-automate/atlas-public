/**
 * A stored thumbnail as an image URL for as long as the component shows it.
 *
 * @packageDocumentation
 */
import { useEffect, useState } from 'react';
import { useApp } from '../app-context.tsx';

/** An object URL of the blob `thumbKey`, or `undefined` while it loads, when absent or missing. */
export function useThumbnail(thumbKey: string | undefined): string | undefined {
  const { repository } = useApp();
  // The URL is kept with the key it was made for, so a stale one is never shown for a new key.
  const [made, setMade] = useState<{ readonly key: string; readonly url: string } | undefined>();
  useEffect(() => {
    if (thumbKey === undefined) return;
    let url: string | undefined;
    let current = true;
    void repository.media.blob(thumbKey).then((blob) => {
      if (!current || blob === undefined) return;
      url = URL.createObjectURL(blob);
      setMade({ key: thumbKey, url });
    });
    return () => {
      current = false;
      if (url !== undefined) URL.revokeObjectURL(url);
    };
  }, [repository, thumbKey]);
  return made !== undefined && made.key === thumbKey ? made.url : undefined;
}
