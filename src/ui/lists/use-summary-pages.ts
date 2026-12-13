/**
 * Paging through a class's summaries as a list scrolls (Phase 5 C1; DECISIONS › List sort): keyset
 * pages in natural name order, each starting after the last row shown, with what each row's list
 * card shows beyond its summary (DECISIONS › List cards).
 *
 * @packageDocumentation
 */
import { useIonViewWillEnter } from '@ionic/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { CardFacts } from '../../persistence/card-facts.ts';
import type { ListFilter } from '../../persistence/list-filters.ts';
import type { SummaryRow } from '../../persistence/database.ts';
import type { RecordRepository } from '../../persistence/record-repository.ts';

/** Rows read per page: a screenful several times over, so a fast flick rarely waits. */
export const SUMMARY_PAGE_SIZE = 50;

/** The rows read so far. */
export interface SummaryPages {
  readonly state: 'loading' | 'ready' | 'failed';
  readonly rows: readonly SummaryRow[];
  /** Each row's card facts, by record ID. */
  readonly facts: ReadonlyMap<string, CardFacts>;
  /** True once the last row of the class has been read. */
  readonly done: boolean;
  readonly error?: unknown;
}

/** What a read gives: rows to add (or to replace them all with) and their card facts. */
interface PageRead {
  readonly rows: readonly SummaryRow[];
  readonly facts: ReadonlyMap<string, CardFacts>;
  readonly done: boolean;
}

const NO_FILTERS: readonly ListFilter[] = [];

const EMPTY: SummaryPages = { state: 'loading', rows: [], facts: new Map(), done: false };

/** Reads up to `limit` rows after `after`, with their card facts. */
async function readPage(
  repository: RecordRepository,
  projectId: string,
  classId: string,
  limit: number,
  after?: SummaryRow,
): Promise<PageRead> {
  const rows = await repository.summaryPage(projectId, classId, {
    limit,
    ...(after === undefined ? {} : { after }),
  });
  return { rows, facts: await repository.cardFacts(rows), done: rows.length < limit };
}

/**
 * The summaries of `classId` in `projectId`, a page at a time: `more` reads the next page (call
 * it as the list nears its end). Each time the page comes back into view the rows shown so far are
 * read again in one query, so an edit elsewhere shows without losing the place. With `filters`
 * (pass a stable array) the matching rows are read whole instead (DECISIONS › List filters). A
 * result that arrives after a newer read started is dropped.
 */
export function useSummaryPages(
  repository: RecordRepository,
  projectId: string,
  classId: string,
  filters: readonly ListFilter[] = NO_FILTERS,
): SummaryPages & { readonly more: () => Promise<void> } {
  const [pages, setPages] = useState<SummaryPages & { readonly key: string }>({
    ...EMPTY,
    key: '',
  });
  const key = `${projectId}\u0000${classId}\u0000${JSON.stringify(filters)}`;
  const shown = pages.key === key ? pages : { ...EMPTY, key };
  const current = useRef(shown);
  const ticket = useRef(0);
  const busy = useRef(false);
  useEffect(() => {
    current.current = shown;
  });

  /** Runs `read` and applies its result if no newer read started meanwhile. */
  const run = useCallback(
    async (read: (now: SummaryPages) => Promise<SummaryPages>) => {
      const mine = ++ticket.current;
      busy.current = true;
      try {
        const next = await read(current.current);
        if (mine === ticket.current) setPages({ ...next, key });
      } catch (error: unknown) {
        if (mine === ticket.current) setPages({ ...current.current, state: 'failed', error, key });
      } finally {
        if (mine === ticket.current) busy.current = false;
      }
    },
    [key],
  );

  const refresh = useCallback(
    () =>
      run(async (now) => {
        if (filters.length > 0) {
          const rows = await repository.filteredSummaries(projectId, classId, filters);
          return { state: 'ready', rows, facts: await repository.cardFacts(rows), done: true };
        }
        const limit = Math.max(SUMMARY_PAGE_SIZE, now.rows.length);
        const read = await readPage(repository, projectId, classId, limit);
        return { state: 'ready', ...read };
      }),
    [run, repository, projectId, classId, filters],
  );

  const more = useCallback(async () => {
    // Checked before the read starts, so asking for more while a read runs does not drop it.
    if (busy.current || current.current.done || current.current.state !== 'ready') return;
    await run(async (now) => {
      const read = await readPage(
        repository,
        projectId,
        classId,
        SUMMARY_PAGE_SIZE,
        now.rows.at(-1),
      );
      return {
        state: 'ready',
        rows: [...now.rows, ...read.rows],
        facts: new Map([...now.facts, ...read.facts]),
        done: read.done,
      };
    });
  }, [run, repository, projectId, classId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);
  useIonViewWillEnter(() => void refresh(), [refresh]);
  return { ...shown, more };
}
