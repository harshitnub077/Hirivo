import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, type SearchRun } from '../../db';
import { isSearching, requestSearch } from '../../services/discover/session';

/** The shared search: whether it is running, how far it is, and a way to start one. */
export function useSearch() {
  const [error, setError] = useState<string | null>(null);
  const [asked, setAsked] = useState(false); // between the press and the first progress
  const [, tick] = useState(0);
  const rows = useLiveQuery(() => db.searchRun.toArray(), []);
  const run: SearchRun | undefined = rows?.[0];
  const running = isSearching(run);
  useEffect(() => {
    if (!asked && !running) return;
    if (running) setAsked(false);
    // Notices a run that died, which sends no update of its own.
    const t = setInterval(() => (tick((n) => n + 1), setAsked(false)), 15_000);
    return () => clearInterval(t);
  }, [asked, running]);
  const start = async () => {
    setError(null);
    setAsked(true);
    try {
      await requestSearch();
    } catch (err: any) {
      setAsked(false);
      setError(err?.message || 'The search could not start. Close and reopen Hirivo, then try again.');
    }
  };
  return { run, running: running || asked, loaded: rows !== undefined, error: error || (!running && run?.error) || null, start };
}

/** How far the sites are, 0 to 100. Undefined while it checks what it found: that has no count. */
export const progressValue = (run: SearchRun | undefined): number | undefined =>
  run && !run.finishedAt && run.phase === 'searching' && run.sitesTotal ? Math.round((run.sitesDone / run.sitesTotal) * 100) : undefined;

/** What a running search is doing, in one line. */
export function progressText(run: SearchRun | undefined): string {
  if (!run || run.finishedAt || !run.sitesTotal) return 'Starting the search…';
  if (run.phase === 'checking') return `${run.found} matches. Checking the new ones for fakes…`;
  if (run.phase === 'companies') return `${run.found} matches. Reading about the companies on LinkedIn…`;
  if (run.phase === 'posts') return `${run.found} matches. Looking for hiring posts…`;
  return `Searching: ${run.sitesDone} of ${run.sitesTotal} sites done, ${run.found} ${run.found === 1 ? 'match' : 'matches'} so far…`;
}
