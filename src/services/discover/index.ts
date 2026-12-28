// Discover: pulls jobs from LinkedIn, Naukri, Indeed, Internshala, Unstop, company boards and the
// public remote boards, filters them to the user's search (role, internship or job, place and
// radius, how recent), scores them and keeps a local feed. Sources are cached per search and paced.
import { db, DiscoveredJob, JobSource, SearchProfile, UserSettings } from '../../db';
import { getSettings } from '../../db/settings';
import { matchesTargets } from '../watchlist';
import { cleanTargets, spelled } from '../targets';
import { fetchArbeitnow, fetchHimalayas, fetchJobicy, fetchRemoteOk, fetchRemotive } from './boards';
import { fetchHn } from './hn';
import { fetchYc } from './yc';
import { companyKey } from '../companyName';
import { scoreJob, withPosting } from './rank';
import { relatedNames } from './roles';
import { tasteFrom } from './taste';
import { cityOf } from './geo';
import { searchLinkedIn } from './sources/linkedin';
import { searchInternshala } from './sources/internshala';
import { searchUnstop } from './sources/unstop';
import { searchIndeed, searchNaukri } from './sources/portals';
import { searchInternLists, searchRemoteJobs, searchSmartRecruiters, searchStartupBoards, searchTheHub, searchWorkable, STARTUP_BOARDS } from './sources/world';
import { FEED_COUNT, searchFeeds } from './sources/feeds';
import { searchWeb, WEB_COUNT } from './sources/web';
import { learnFromJobs, searchCompanyBoards, SEED_BOARDS } from '../companyBoards';
import { regionOf } from './region';
import { SourceBlocked, type MatchProfile, type RawJob, type SearchHost } from './types';

export type { MatchProfile, RawJob, SearchHost } from './types';

const HOUR = 3_600_000;

interface Source {
  id: JobSource;
  label: string;
  site: string;
  every: number;
  /** Ask at most this often, even when the user presses Search: these change slowly or are large. */
  atMostEvery?: number;
  /** Reads pages through the browser (fetch or a background tab), so it needs a SearchHost. */
  needsHost?: boolean;
  /** Only worth asking when the search allows remote work. */
  remoteOnly?: boolean;
  internshipsOnly?: boolean;
  /** Calls `limited` when the site asked to slow down before it was finished. */
  fetch: (p: MatchProfile, host?: SearchHost, limited?: () => void) => Promise<RawJob[]>;
}

// Order matters for de-duplication: direct company boards first, then the job sites.
export const SOURCES: Source[] = [
  { id: 'watchlist', label: 'Your watchlist', site: '', every: 0, fetch: () => fetchWatchlistRoles() },
  { id: 'yc', label: 'YC startups', site: 'https://www.ycombinator.com/companies', every: 12 * HOUR, fetch: (p) => fetchYc(p) },
  { id: 'linkedin', label: 'LinkedIn', site: 'https://www.linkedin.com/jobs', every: 2 * HOUR, needsHost: true, fetch: (p, h, limited) => searchLinkedIn(p, h!, { onLimit: limited }) },
  { id: 'naukri', label: 'Naukri', site: 'https://www.naukri.com', every: 3 * HOUR, needsHost: true, fetch: (p, h) => searchNaukri(p, h!) },
  { id: 'indeed', label: 'Indeed', site: 'https://in.indeed.com', every: 3 * HOUR, needsHost: true, fetch: (p, h) => searchIndeed(p, h!) },
  { id: 'internshala', label: 'Internshala', site: 'https://internshala.com', every: 3 * HOUR, needsHost: true, fetch: (p, h) => searchInternshala(p, h!) },
  { id: 'unstop', label: 'Unstop', site: 'https://unstop.com', every: 6 * HOUR, needsHost: true, fetch: (p, h) => searchUnstop(p, h!) },
  { id: 'boards', label: 'Companies’ own boards', site: 'https://jobs.ashbyhq.com', every: 2 * HOUR, needsHost: true, fetch: (p, h) => searchCompanyBoards(p, h!) },
  { id: 'startups', label: `${STARTUP_BOARDS.length} investors’ startup boards`, site: 'https://jobs.accel.com/jobs', every: 8 * HOUR, atMostEvery: 6 * HOUR, needsHost: true, fetch: (p, h) => searchStartupBoards(p, h!) },
  { id: 'workable', label: 'Workable', site: 'https://jobs.workable.com', every: 6 * HOUR, atMostEvery: 3 * HOUR, needsHost: true, fetch: (p, h) => searchWorkable(p, h!) },
  { id: 'smartrecruiters', label: 'SmartRecruiters', site: 'https://jobs.smartrecruiters.com', every: 6 * HOUR, atMostEvery: 3 * HOUR, needsHost: true, fetch: (p, h) => searchSmartRecruiters(p, h!) },
  { id: 'remotejobs', label: 'RemoteJobs.org', site: 'https://remotejobs.org', every: 6 * HOUR, atMostEvery: 3 * HOUR, needsHost: true, remoteOnly: true, fetch: (p, h) => searchRemoteJobs(p, h!) },
  { id: 'github', label: 'Student internship lists', site: 'https://github.com/speedyapply/2027-AI-College-Jobs/blob/main/INTERN_INTL.md', every: 12 * HOUR, atMostEvery: 6 * HOUR, needsHost: true, internshipsOnly: true, fetch: (p, h) => searchInternLists(p, h!) },
  { id: 'thehub', label: 'The Hub (Nordic startups)', site: 'https://thehub.io', every: 12 * HOUR, atMostEvery: 6 * HOUR, needsHost: true, remoteOnly: true, fetch: (p, h) => searchTheHub(p, h!) },
  { id: 'feeds', label: `${FEED_COUNT} small remote-job sites`, site: 'https://weworkremotely.com', every: 6 * HOUR, atMostEvery: 3 * HOUR, needsHost: true, remoteOnly: true, fetch: (_p, h) => searchFeeds(h!) },
  { id: 'web', label: 'Posts and articles', site: 'https://bsky.app', every: 4 * HOUR, atMostEvery: 2 * HOUR, needsHost: true, fetch: (p, h) => searchWeb(p, h!) },
  { id: 'hn', label: 'HN Who is hiring', site: 'https://news.ycombinator.com', every: 12 * HOUR, fetch: () => fetchHn() },
  { id: 'remotive', label: 'Remotive', site: 'https://remotive.com', every: 6 * HOUR, remoteOnly: true, fetch: () => fetchRemotive() },
  { id: 'remoteok', label: 'Remote OK', site: 'https://remoteok.com', every: 6 * HOUR, remoteOnly: true, fetch: () => fetchRemoteOk() },
  { id: 'himalayas', label: 'Himalayas', site: 'https://himalayas.app', every: 6 * HOUR, remoteOnly: true, fetch: (p) => fetchHimalayas(p.search.jobType === 'fulltime' ? p.targets : p.queries, !p.search.noAbroad) },
  { id: 'jobicy', label: 'Jobicy', site: 'https://jobicy.com', every: 6 * HOUR, remoteOnly: true, fetch: () => fetchJobicy() },
  { id: 'arbeitnow', label: 'Arbeitnow', site: 'https://www.arbeitnow.com', every: 6 * HOUR, remoteOnly: true, fetch: () => fetchArbeitnow() },
];

/** How many separate job sites a search asks, and how many companies' own boards it starts with. */
export const SITE_COUNT = SOURCES.filter((s) => s.site && !['startups', 'feeds', 'web', 'boards'].includes(s.id)).length + STARTUP_BOARDS.length + FEED_COUNT + WEB_COUNT;
export const BOARD_COUNT = SEED_BOARDS.length;

async function fetchWatchlistRoles(): Promise<RawJob[]> {
  const companies = await db.watchlist.toArray();
  return companies.flatMap((c) =>
    c.roles.map((r) => ({
      source: 'watchlist' as const,
      sourceId: `${c.id}:${r.id}`,
      sourceLabel: `${c.name} board`,
      title: r.title,
      company: c.name,
      location: r.location,
      remote: /remote/i.test(r.location),
      url: r.url,
      postedAt: r.publishedAt ? Date.parse(r.publishedAt) : undefined,
      tags: [],
      applyVia: 'ats' as const,
    }))
  );
}

/** The user's search, with defaults from their profile for anything not set yet. */
export function searchDefaults(s: UserSettings): SearchProfile {
  const level = (s.suggestedRoles || []).find((r) => (s.chosenRoles || []).includes(r.title))?.level;
  const city = cityOf(s.preferredLocation || '');
  const legacy = s.locationPreference;
  return {
    jobType: level === 'intern' ? 'internship' : 'both',
    workModes: ['onsite', 'hybrid', 'remote'],
    experience: level === 'intern' || level === 'entry' ? 'fresher' : level === 'senior' ? '5+' : '0-2',
    city: city?.name || '',
    scope: legacy === 'remote' ? 'remote' : city ? 'radius' : 'india',
    radiusKm: 25,
    postedWithinDays: 7,
    ...s.search,
  };
}

/** What to type into job-site search boxes: the chosen role titles, without level words, then other
 * names for them. A search for both asks for the internship and the job under each name. */
export function searchQueries(s: UserSettings, search: SearchProfile, max = 3): string[] {
  const titles = (s.chosenRoles || []).map((t) => t.replace(/\b(senior|sr\.?|junior|jr\.?|lead|staff|principal|intern(ship)?)\b/gi, '').replace(/\s+/g, ' ').trim());
  const fallback = cleanTargets(s.targetRoles).filter((t) => t.includes(' ') || t.length > 3);
  const seen = new Set<string>();
  const own = [...titles, ...fallback];
  const base = [...own, ...(max > 3 ? relatedNames(own) : [])].filter((q) => q && !seen.has(spelled(q)) && seen.add(spelled(q))).slice(0, max);
  const qs = base.length ? base : ['software engineer'];
  return qs.flatMap((q) => (search.jobType === 'internship' ? [`${q} intern`] : search.jobType === 'both' ? [`${q} intern`, q] : [q]));
}

export async function getMatchProfile(): Promise<MatchProfile> {
  const s = await getSettings();
  const chosen = new Set(s.chosenRoles || []);
  const level = (s.suggestedRoles || []).find((r) => chosen.has(r.title))?.level;
  const search = searchDefaults(s);
  const center = cityOf(search.city);
  const targets = cleanTargets(s.targetRoles);
  const queries = searchQueries(s, search);
  return {
    targets,
    related: relatedNames(targets),
    queries,
    moreQueries: searchQueries(s, search, 8).slice(queries.length),
    skills: (s.skills || []).map((x) => x.toLowerCase()),
    level,
    locationPreference: search.scope === 'remote' ? 'remote' : search.scope === 'india' ? 'india' : 'india',
    smallTeamsOnly: Boolean(s.smallTeamsOnly),
    search,
    center,
  };
}

const cacheKey = (id: JobSource) => `discover:${id}`;
/** A source's cached results are only reused for the same search. */
const searchKey = (p: MatchProfile) => JSON.stringify([p.queries, p.search, p.locationPreference]);

/** True when `now` asks for everything `before` did and more: internships before, both now. */
function widened(before: string | undefined, now: string): boolean {
  try {
    const [q1, s1, l1] = JSON.parse(before || '');
    const [q2, s2, l2] = JSON.parse(now);
    return s2.jobType === 'both' && JSON.stringify([{ ...s1, jobType: '' }, l1]) === JSON.stringify([{ ...s2, jobType: '' }, l2]) && q1.every((q: string) => q2.includes(q));
  } catch {
    return false;
  }
}

/** The longest one site may take. LinkedIn is read slowly on purpose. */
const patience = (id: JobSource) => (id === 'linkedin' ? 5 : 3) * 60_000;
function inTime<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([work, new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error('It took too long to answer.')), ms)))]).finally(() => clearTimeout(timer));
}

async function loadSource(src: Source, asked: MatchProfile, force: boolean, host?: SearchHost): Promise<RawJob[]> {
  const last = await db.sourceFetches.get(src.id);
  const search = searchKey(asked);
  if (src.atMostEvery && last?.jobs && last.search === search && Date.now() - last.fetchedAt < src.atMostEvery) return last.jobs;
  // LinkedIn's older postings are kept from the last search, so within a day only the new ones are asked for.
  const profile = src.id === 'linkedin' && last && !last.error && !last.limited && last.search === search && last.count > 0 && Date.now() - last.fetchedAt < 20 * HOUR ? { ...asked, onlyNew: true } : asked;
  const hasStorage = typeof chrome !== 'undefined' && !!chrome.storage?.local;
  const cached = hasStorage ? (await chrome.storage.local.get(cacheKey(src.id)))[cacheKey(src.id)] : undefined;
  const fresh = cached && cached.pref === search && Date.now() - cached.at < src.every;
  if (fresh && !force) return cached.jobs;
  try {
    let limited = false;
    const jobs = await inTime(src.fetch(profile, host, () => void (limited = true)), patience(src.id));
    if (hasStorage && src.every > 0) await chrome.storage.local.set({ [cacheKey(src.id)]: { at: Date.now(), pref: search, jobs } });
    await db.sourceFetches.put({ id: src.id, fetchedAt: Date.now(), count: jobs.length, search, limited, ...(src.atMostEvery ? { jobs } : {}) });
    return jobs;
  } catch (err: any) {
    await db.sourceFetches.put({ id: src.id, fetchedAt: Date.now(), count: 0, search: last?.search, error: err instanceof SourceBlocked ? `Blocked: ${err.message}` : err.message });
    return cached?.jobs || [];
  }
}

/** The same job on several sites: same company, same title, same city (or remote). */
// "AI Internship (Remote) - 6 months" and "AI Intern" at one company are the same opening.
const titleKey = (t: string) =>
  spelled(t)
    .replace(/[([][^)\]]*(?:remote|wfh|work from home|month|stipend|india|paid)[^)\]]*[)\]]/g, ' ')
    .replace(/\s[-–|,]\s*(?:remote|wfh|work from home|india|\d+ months?)\b.*$/, ' ')
    .replace(/\binternships?\b|\binterns\b/g, 'intern')
    .replace(/&/g, 'and')
    .replace(/[^\p{L}\p{N}+#]+/gu, '');
const roleKey = (j: Pick<RawJob, 'company' | 'title'>) => `${companyKey(j.company)}|${titleKey(j.title)}`;
export const dedupeKey = (j: Pick<RawJob, 'company' | 'title' | 'location' | 'remote'>) => {
  const place = cityOf(j.location)?.name || (j.remote ? 'remote' : j.location.split(/[,(]/)[0]);
  return `${roleKey(j)}|${place.toLowerCase().replace(/[^a-z0-9]+/g, '')}`;
};

export interface DiscoverResult {
  added: number;
  total: number;
  newTopMatches: DiscoveredJob[];
}

// Which copy of a duplicated job to keep: the company's own board first, then the copy with the
// clearest way to apply (LinkedIn links out to company sites; Internshala and Naukri apply in place).
const SOURCE_RANK: Partial<Record<JobSource, number>> = { watchlist: 0, boards: 0, yc: 0, startups: 1, linkedin: 1, workable: 2, smartrecruiters: 2, internshala: 2, naukri: 3, indeed: 4, unstop: 5, hn: 6 };
const rankOf = (s: JobSource) => SOURCE_RANK[s] ?? 7;

function toRow(raw: RawJob, result: { score: number; reasons: string[]; distanceKm?: number }, prev: DiscoveredJob | undefined, now: number, scope: string): DiscoveredJob {
  return {
    id: `${raw.source}:${raw.sourceId}`,
    source: raw.source,
    sourceLabel: raw.sourceLabel,
    sourceUrl: raw.sourceUrl,
    kind: raw.kind || 'job',
    title: raw.title,
    company: raw.company,
    location: raw.location,
    remote: raw.remote,
    url: raw.url,
    postedAt: raw.postedAt,
    salary: raw.salary,
    tags: raw.tags.slice(0, 8),
    snippet: raw.snippet?.slice(0, 400),
    teamSize: raw.teamSize,
    smallTeamReason: raw.smallTeamReason,
    internship: raw.internship,
    distanceKm: result.distanceKm,
    applyVia: raw.applyVia,
    score: result.score,
    matchReasons: result.reasons,
    status: prev?.status || 'new',
    firstSeenAt: prev?.firstSeenAt || now,
    appliedAt: prev?.appliedAt,
    nudgedAt: prev?.nudgedAt,
    screenedAt: prev?.screenedAt,
    scamLevel: prev?.scamLevel,
    scamNote: prev?.scamNote,
    posting: prev?.posting,
    ...regionOf(raw, scope),
    companySize: raw.companySize,
    applicants: prev?.applicants,
    record: prev?.record,
  };
}

/**
 * Asks every site at once and saves each one's jobs as it answers, so matches appear within seconds.
 * When the same job appears twice, the better copy wins. Without a `host` (no browser to read pages
 * with), the job-site sources are skipped.
 */
export async function runDiscover({ force = false, host, only, onProgress }: { force?: boolean; host?: SearchHost; only?: JobSource; /* ask this site alone and leave the others' jobs as they are */ onProgress?: (p: { sitesDone: number; sitesTotal: number; found: number }) => unknown } = {}): Promise<DiscoverResult> {
  const profile = await getMatchProfile();
  const existing = new Map((await db.discovered.toArray()).map((j) => [j.id, j]));
  const now = Date.now();
  const byKey = new Map<string, DiscoveredJob>();
  const byRole = new Map<string, Set<string>>(); // role → its keys, so finding a duplicate doesn't scan every job
  const taste = tasteFrom([...existing.values()]);
  // The same role in two different cities is two jobs; a copy with no city ("Worldwide", "Remote")
  // is the same job as any city's copy.
  const placed = (j: Pick<RawJob, 'location'>) => !!cityOf(j.location);
  const sameJob = (raw: RawJob, key: string) =>
    byKey.get(key) ?? [...(byRole.get(roleKey(raw)) ?? [])].map((k) => byKey.get(k)).find((r) => r && (!placed(r) || !placed(raw)));

  const ingest = async (raws: RawJob[]) => {
    const replaced: string[] = [];
    const rows: DiscoveredJob[] = [];
    for (const raw of raws) {
      if (!raw.title || !raw.company || !raw.url) continue;
      const key = dedupeKey(raw);
      const have = sameJob(raw, key);
      // One copy says "Remote", another says which countries: believe the one that says.
      const says = regionOf(raw, profile.search.scope).openTo === 'limited';
      if (have && rankOf(raw.source) >= rankOf(have.source)) {
        if (says && have.openTo === 'unclear') {
          Object.assign(have, { openTo: 'limited', location: raw.location, score: Math.max(0, have.score - 30) });
          rows.push(have);
        }
        continue;
      }
      const result = scoreJob(raw, profile, now);
      if (!result || result.score < 25) continue;
      const liked = taste(raw);
      result.score = Math.max(0, Math.min(100, result.score + liked.delta));
      if (liked.reason) result.reasons.push(liked.reason);
      const row = toRow(raw, result, existing.get(`${raw.source}:${raw.sourceId}`), now, profile.search.scope);
      Object.assign(row, withPosting(row, profile)); // the description read in an earlier search still counts
      if (have?.openTo === 'limited' && row.openTo === 'unclear') Object.assign(row, { openTo: 'limited', location: have.location, score: Math.max(0, row.score - 30) });
      if (have) {
        replaced.push(have.id);
        byKey.delete(dedupeKey(have));
      }
      byKey.set(key, row);
      byRole.set(roleKey(raw), (byRole.get(roleKey(raw)) ?? new Set()).add(key));
      rows.push(row);
    }
    await db.transaction('rw', db.discovered, async () => {
      // Never drop something the user acted on, even if a better copy turned up.
      const current = new Map((await db.discovered.bulkGet([...replaced, ...rows.map((j) => j.id)])).filter((j) => !!j).map((j) => [j.id, j.status]));
      await db.discovered.bulkDelete(replaced.filter((id) => (current.get(id) || 'new') === 'new'));
      // A search takes a minute or two: keep what the user saved or dismissed meanwhile.
      await db.discovered.bulkPut(rows.map((j) => ({ ...j, status: current.get(j.id) ?? j.status })));
    });
  };

  const allowsRemote = profile.search.scope === 'remote' || profile.search.workModes.includes('remote');
  const linkedinOnly = Boolean(profile.search.linkedinOnly);
  const usable = SOURCES.filter((s) => (!s.needsHost || host) && (!s.remoteOnly || allowsRemote) && (!s.internshipsOnly || profile.search.jobType !== 'fulltime') && (!only || s.id === only) && (!linkedinOnly || s.id === 'linkedin' || s.id === 'watchlist'));
  let sitesDone = 0;
  let saving: Promise<unknown> = Promise.resolve();
  await onProgress?.({ sitesDone, sitesTotal: usable.length, found: 0 });
  const before = new Map((await db.sourceFetches.toArray()).map((f) => [f.id, f.search]));
  await Promise.all(
    usable.map(async (src) => {
      const raws = await loadSource(src, profile, force, host);
      // Every link to a company's own board teaches Hirivo that company.
      if (src.id !== 'boards') await learnFromJobs(raws).catch(() => undefined);
      // One at a time: two sites saving together could both keep their copy of the same job.
      saving = saving.then(() => ingest(raws));
      await saving;
      sitesDone++;
      await onProgress?.({ sitesDone, sitesTotal: usable.length, found: byKey.size });
    })
  );

  // Clear untouched jobs this search didn't return. Two exceptions, both only for the same search as
  // before: a site that failed keeps its earlier jobs, and LinkedIn keeps postings still recent enough.
  const key = searchKey(profile);
  const failed = new Set((await db.sourceFetches.toArray()).filter((f) => f.error).map((f) => f.id));
  const inWindow = (j: DiscoveredJob) => !j.postedAt || now - j.postedAt <= (profile.search.postedWithinDays + 0.5) * 86_400_000;
  const keepIds = new Set([...byKey.values()].map((j) => j.id));
  const kept = [...existing.values()].filter((j) => j.status === 'new' && !keepIds.has(j.id) && (before.get(j.source) === key || widened(before.get(j.source), key)) && (failed.has(j.source) || j.source === 'linkedin' || (only && j.source !== only)) && inWindow(j) && !byKey.has(dedupeKey(j)));
  kept.forEach((j) => keepIds.add(j.id));
  // Hiring posts aren't found by these sites, so a search doesn't clear them; they go when they are old.
  const livePost = (j: DiscoveredJob) => j.source === 'posts' && now - (j.postedAt ?? j.firstSeenAt) < 45 * 86_400_000;
  const candidates = [...existing.values()].filter((j) => j.status === 'new' && !keepIds.has(j.id) && !livePost(j)).map((j) => j.id);
  const stale = (await db.discovered.bulkGet(candidates)).filter((j) => j?.status === 'new').map((j) => j!.id);
  await db.discovered.bulkDelete(stale);

  const all = [...byKey.values()];
  const added = all.filter((j) => !existing.has(j.id) && j.openTo !== 'limited');
  return {
    added: added.length,
    total: [...all, ...kept].filter((j) => j.openTo !== 'limited').length,
    newTopMatches: added.filter((j) => j.kind === 'job' && j.score >= 60 && matchesTargets(j.title, profile.targets)).sort((a, b) => b.score - a.score),
  };
}

/** Jobs the user saves from a search page they are viewing (LinkedIn, Naukri, Indeed…). */
export async function savePageJobs(jobs: RawJob[]): Promise<number> {
  const profile = await getMatchProfile();
  const now = Date.now();
  const existing = new Map((await db.discovered.bulkGet(jobs.map((j) => `page:${j.sourceId}`))).filter(Boolean).map((j) => [j!.id, j!]));
  const rows: DiscoveredJob[] = jobs.map((raw) => {
    const result = scoreJob(raw, { ...profile, locationPreference: 'anywhere', targets: [] }, now);
    const prev = existing.get(`page:${raw.sourceId}`);
    return {
      id: `page:${raw.sourceId}`,
      source: 'page',
      sourceLabel: raw.sourceLabel,
      kind: 'job',
      title: raw.title,
      company: raw.company,
      location: raw.location,
      remote: raw.remote,
      url: raw.url,
      postedAt: raw.postedAt,
      tags: [],
      score: result?.score ?? 30,
      matchReasons: result?.reasons ?? [],
      // Saving the same search page again must not undo "applied" on a job from it.
      status: prev && prev.status !== 'new' && prev.status !== 'dismissed' ? prev.status : 'saved',
      firstSeenAt: prev?.firstSeenAt || now,
      appliedAt: prev?.appliedAt,
      nudgedAt: prev?.nudgedAt,
      posting: raw.posting ?? prev?.posting,
    };
  });
  await db.discovered.bulkPut(rows);
  return rows.length;
}

/** The same order, with a third and later job from one company moved down so it can't fill the screen. */
export function spread(jobs: DiscoveredJob[]): DiscoveredJob[] {
  const seen = new Map<string, number>();
  const rank = new Map<string, number>();
  for (const j of jobs) {
    const c = companyKey(j.company) || j.id;
    const n = seen.get(c) ?? 0;
    seen.set(c, n + 1);
    rank.set(j.id, j.score - Math.max(0, n - 1) * 12);
  }
  return [...jobs].sort((a, b) => Number(isOnLinkedIn(b)) - Number(isOnLinkedIn(a)) || rank.get(b.id)! - rank.get(a.id)!);
}

/** LinkedIn first, then the best match first: the order used everywhere a list or a pick is made. */
export const linkedInFirst = (a: DiscoveredJob, b: DiscoveredJob) => Number(isOnLinkedIn(b)) - Number(isOnLinkedIn(a)) || b.score - a.score;
export const isOnLinkedIn = (j: Pick<DiscoveredJob, 'url'>) => /^https:\/\/[a-z]*\.?linkedin\.com\//.test(j.url);

export async function setJobStatus(id: string, status: DiscoveredJob['status']) {
  await db.discovered.update(id, { status, ...(status === 'applied' ? { appliedAt: Date.now() } : {}) });
}
