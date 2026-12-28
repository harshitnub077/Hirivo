// One search from start to finish: ask the sites, check the new matches for fakes, hand the good ones
// to Automation if it is on. Runs in the offscreen document so it carries on when the user changes
// screen or closes the panel, and writes its progress to the database for every screen to show.
import { db, type JobSource, type SearchRun } from '../../db';
import { getSettings } from '../../db/settings';
import { autoEnqueueNewMatches } from '../autopilot/auto';
import { findHiringPosts } from '../hiringPosts';
import { readTopCompanies } from '../linkedinCompany';
import { runDiscover } from './index';
import { screenMatches } from './screen';
import type { SearchHost } from './types';

const BEAT = 5000;

/** Still going? A run whose page was closed stops updating and no longer counts. */
export const isSearching = (run: SearchRun | undefined, now = Date.now()) => !!run && !run.finishedAt && now - run.updatedAt < 6 * BEAT;

type Brief = { title: string; company: string };
const brief = ({ title, company }: Brief): Brief => ({ title, company });

/** Null when a search is already running. */
export async function runSearch(host: SearchHost | undefined, only?: JobSource): Promise<{ newTopMatches: Brief[]; handedOver: Brief[]; linkedinLimited: boolean } | null> {
  const startedAt = Date.now();
  // Claimed in one transaction, so two screens can't both start one.
  const claimed = await db.transaction('rw', db.searchRun, async () => {
    if (isSearching(await db.searchRun.get('current'), startedAt)) return false;
    await db.searchRun.put({ id: 'current', startedAt, updatedAt: startedAt, phase: 'searching', sitesDone: 0, sitesTotal: 0, found: 0, added: 0, flagged: 0, started: 0 });
    return true;
  });
  if (!claimed) return null;
  const set = (patch: Partial<SearchRun>) => db.searchRun.update('current', { ...patch, updatedAt: Date.now() });
  const beat = setInterval(() => void set({}), BEAT);
  try {
    const r = await runDiscover({ force: true, host, only, onProgress: (p) => set(p) });
    const asked = (await db.sourceFetches.toArray()).filter((f) => f.fetchedAt >= startedAt && f.id !== 'watchlist' && f.id !== only);
    // Some sites answer an unreachable page with an empty list instead of an error.
    if (asked.some((f) => f.error) && asked.every((f) => f.error || f.count === 0)) throw new Error('No job site answered. Check your internet connection, then search again.');
    await set({ phase: 'checking', found: r.total, added: r.added });
    // Read the new matches and flag likely fakes before anything is applied to or written.
    const { flagged } = await screenMatches().catch(() => ({ flagged: 0 }));
    const fakes = new Set((await db.discovered.toArray()).filter((j) => j.scamLevel === 'risk').map((j) => j.id));
    // Settings are read now, not at the start: the user may have pressed Start or Pause meanwhile.
    // Not only this search's: matches left over when yesterday's limit was reached get their turn too.
    const handed = await autoEnqueueNewMatches(await getSettings());
    await set({ flagged, started: handed.length });
    if (host) {
      await set({ phase: 'companies' });
      await readTopCompanies().catch(() => 0);
    }
    if (host && !only) {
      await set({ phase: 'posts' });
      await findHiringPosts().catch(() => 0);
    }
    const linkedin = await db.sourceFetches.get('linkedin');
    // A few unread ones are jobs LinkedIn has taken down; many mean it stopped answering.
    const unread = (await db.discovered.where('status').equals('new').toArray()).filter((j) => j.source === 'linkedin' && !j.posting).length;
    return { linkedinLimited: Boolean(linkedin?.limited || linkedin?.error || unread > 5), newTopMatches: r.newTopMatches.filter((j) => !fakes.has(j.id)).slice(0, 5).map(brief), handedOver: handed.map(brief) };
  } catch (err: any) {
    await set({ error: err?.message || 'The search stopped.' });
    throw err;
  } finally {
    clearInterval(beat);
    await set({ phase: 'done', finishedAt: Date.now() });
  }
}

/** Asks for a search now. In the extension it runs in the background; the demo runs it in the page. */
export async function requestSearch(): Promise<void> {
  if (typeof chrome !== 'undefined' && chrome.runtime?.id) {
    const r = await chrome.runtime.sendMessage({ action: 'SEARCH_START' });
    if (r?.error) throw new Error(r.error);
  } else await runSearch(undefined);
}
