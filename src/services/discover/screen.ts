// Screens new matches for fakes before anyone applies or writes to them. LinkedIn's search results
// carry no description, so the best new ones are read logged-out (never with the user's account),
// a couple of seconds apart, and go through Scam Shield and the repost check. The result is kept
// on the job, so nothing is read twice.
import { db, type DiscoveredJob, type PostingInfo } from '../../db';
import { recordFingerprint } from '../repostFingerprint';
import { checkScam } from '../scamShield';
import { jobIdOf } from '../autopilot/queue';
import { getMatchProfile } from './index';
import { withPosting } from './rank';
import { judgeRecord, parseInternshalaRecord } from './internshalaCheck';
import { linkedInPosting } from './sources/linkedin';
import { sleep } from './sources/common';
import { SourceBlocked } from './types';

export const SCREEN_PER_RUN = 60;

export interface ScreenResult {
  screened: number;
  flagged: number;
}

type LinkedInPosting = NonNullable<Awaited<ReturnType<typeof linkedInPosting>>>;
export const postingInfo = (p: LinkedInPosting): PostingInfo => ({
  readAt: Date.now(),
  description: p.description.slice(0, 6000),
  poster: p.poster,
  companyUrl: p.companyUrl,
  applyUrl: p.applyUrl,
  applicants: p.applicants,
  seniority: p.seniority,
  employment: p.employment,
  industry: p.industry,
});

/** Reads one LinkedIn job now, when the user opens its details before the search got to it. */
export async function readPostingInfo(j: DiscoveredJob): Promise<PostingInfo | undefined> {
  const p = await linkedInPosting(j.url);
  if (!p) return undefined;
  const posting = postingInfo(p);
  await db.discovered.update(j.id, { posting });
  return posting;
}

/**
 * Checks new matches for fakes. LinkedIn jobs and Internshala companies need a page read each, so each
 * site has its own queue, one page at a time; everything else is checked from the text already here.
 */
export async function screenMatches({ max = SCREEN_PER_RUN, pauseMs = 2000 } = {}): Promise<ScreenResult> {
  const rows = (await db.discovered.where('status').equals('new').toArray())
    .filter((j) => j.kind !== 'company' && (!j.screenedAt || (j.source === 'linkedin' && !j.posting) || (j.source === 'internshala' && !j.record)))
    .sort((a, b) => b.score - a.score);
  const result: ScreenResult = { screened: 0, flagged: 0 };
  const profile = await getMatchProfile();

  const finish = async (j: DiscoveredJob, description: string, extra: Partial<DiscoveredJob> = {}, first?: { tone: 'risk' | 'caution'; text: string }) => {
    const { findings } = checkScam({ title: j.title, description });
    if (first) findings.unshift(first);
    const repost = description.length > 200 ? await recordFingerprint({ id: jobIdOf(j.url), company: j.company, description }).catch(() => null) : null;
    if (repost?.finding) findings.push(repost.finding);
    const worst = findings.find((f) => f.tone === 'risk') || findings[0];
    await db.discovered.update(j.id, { screenedAt: Date.now(), scamLevel: worst?.tone ?? 'clear', scamNote: worst?.text, snippet: j.snippet || description.slice(0, 400) || undefined, ...extra, ...(extra.posting ? withPosting({ ...j, posting: extra.posting }, profile) : {}) } satisfies Partial<DiscoveredJob>);
    result.screened++;
    if (worst?.tone === 'risk') result.flagged++;
  };

  const linkedin = async () => {
    for (const [i, j] of rows.filter((x) => x.source === 'linkedin').slice(0, max).entries()) {
      if (i) await sleep(pauseMs);
      try {
        const posting = await linkedInPosting(j.url);
        if (posting) await finish(j, posting.description, { posting: postingInfo(posting) });
      } catch (err) {
        if (err instanceof SourceBlocked) return; // left unscreened; the next search picks it up
      }
    }
  };

  // One page per company: its hiring record is the same on all of its listings.
  const internshala = async () => {
    const byCompany = new Map<string, DiscoveredJob[]>();
    for (const j of rows.filter((x) => x.source === 'internshala')) byCompany.set(j.company.toLowerCase(), [...(byCompany.get(j.company.toLowerCase()) || []), j]);
    for (const [i, listings] of [...byCompany.values()].slice(0, max).entries()) {
      if (i) await sleep(pauseMs * 0.6);
      const res = await fetch(listings[0].url, { credentials: 'omit' }).catch(() => null);
      if (res?.status === 429 || res?.status === 403) return;
      const record = res?.ok ? parseInternshalaRecord(await res.text()) : null;
      if (!record) continue;
      const { tone, note } = judgeRecord(record);
      for (const [k, j] of listings.entries()) await finish(j, k ? j.snippet || '' : record.description, { record: note, ...(k ? {} : { applicants: record.applicants }) }, tone && { tone, text: note });
    }
  };

  const others = async () => {
    for (const j of rows.filter((x) => x.source !== 'linkedin' && x.source !== 'internshala')) await finish(j, j.posting?.description || j.snippet || '');
  };
  await Promise.all([linkedin(), internshala(), others()]);
  return result;
}
