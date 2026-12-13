/**
 * The tab a screen sits in, so links from it (a linked record, a new record) open in the same
 * tab's stack and Back returns to it. Each tab's routes are wrapped in {@link CurrentTab}.
 *
 * @packageDocumentation
 */
import { createContext, useContext, type ReactNode } from 'react';
import { FIRST_TAB, type TabId } from './routes.ts';

const TabContext = createContext<TabId>(FIRST_TAB);

/** Gives the screens inside it their tab. */
export function CurrentTab({
  tab,
  children,
}: {
  readonly tab: TabId;
  readonly children: ReactNode;
}) {
  return <TabContext.Provider value={tab}>{children}</TabContext.Provider>;
}

/** The tab this screen sits in; the first tab outside any. */
export function useCurrentTab(): TabId {
  return useContext(TabContext);
}
