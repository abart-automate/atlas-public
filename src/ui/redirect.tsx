/**
 * A redirect for pages inside an Ionic router outlet.
 *
 * @packageDocumentation
 */
import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';

/**
 * Replaces the current URL with `to`, once per target. React Router's `<Navigate>` navigates on
 * every render, and Ionic keeps visited pages mounted (hidden) in its stack, so a `<Navigate>`
 * page that re-renders later sends the app back to its target from wherever it is. (`navigate`
 * itself changes whenever the URL does, so it cannot be what triggers the redirect either.)
 */
export function Redirect({ to }: { readonly to: string }) {
  const navigate = useNavigate();
  const done = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (done.current === to) return;
    done.current = to;
    void navigate(to, { replace: true });
  }, [navigate, to]);
  return null;
}
