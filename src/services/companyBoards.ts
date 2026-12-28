// Companies' own job boards, read straight from the hiring systems that run them. The list grows by
// itself: every link to one, in a job list, a post, an article or a web search, adds that company, and
// from then on all of its openings are read directly. That is why a doubtful blog or an AI web search
// can help without being trusted: only the company's own live board decides what is a job.
import { db, type BoardAts, type CompanyBoard } from '../db';
import { regionOf } from './discover/region';
import { scoreJob } from './discover/rank';
import { decodeEntities, htmlToText } from './discover/hn';
import type { MatchProfile, RawJob, SearchHost } from './discover/types';
import seeds from './boardSeeds.json';

export interface BoardRef {
  ats: BoardAts;
  slug: string;
}
export const boardId = ({ ats, slug }: BoardRef) => `${ats}:${slug.toLowerCase()}`;
export const SEED_BOARDS = seeds.boards as [BoardAts, string, string][];

const HOUR = 3_600_000;
const EVERY = 20 * HOUR; // each board about once a day
const PER_RUN = 400;
const LANES = 6;
const BUDGET_MS = 140_000;
const MAX_BOARDS = 3000;
const NOT_COMPANIES = /^(?:www|app|apps|api|docs|help|support|blog|jobs?|careers?|embed|j|static|assets|cdn|status|legal|v1|sr-jobs|oneclick-ui|search|company)$/i;

/** The company board behind a link to one of its jobs, or null. */
export function parseBoardUrl(raw: string): BoardRef | null {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  const host = u.hostname.toLowerCase();
  const path = u.pathname.split('/').filter(Boolean).map((s) => decodeURIComponent(s));
  const ref = (ats: BoardAts, slug: string | null | undefined): BoardRef | null => (slug && /^[\w][\w .&-]{0,60}$/.test(slug) && !NOT_COMPANIES.test(slug) ? { ats, slug } : null);
  if (/^(?:job-)?boards\.greenhouse\.io$/.test(host)) return ref('greenhouse', u.searchParams.get('for') || path[0]);
  if (host === 'jobs.lever.co') return ref('lever', path[0]);
  if (host === 'jobs.ashbyhq.com') return ref('ashby', path[0]);
  if (host === 'apply.workable.com') return ref('workable', path[0]);
  if (/^(?:jobs|careers)\.smartrecruiters\.com$/.test(host)) return ref('smartrecruiters', path[0] === 'oneclick-ui' ? path[2] : path[0]);
  const sub = host.match(/^([\w-]+)\.(recruitee\.com|teamtailor\.com|jobs\.personio\.(?:de|com))$/);
  if (sub) return ref(sub[2].startsWith('recruitee') ? 'recruitee' : sub[2].startsWith('teamtailor') ? 'teamtailor' : 'personio', sub[1]);
  return null;
}

const LINK = /https?:(?:\\?\/){2}(?:(?:job-)?boards\.greenhouse\.io|jobs\.lever\.co|jobs\.ashbyhq\.com|apply\.workable\.com|(?:jobs|careers)\.smartrecruiters\.com|[\w-]+\.(?:recruitee\.com|teamtailor\.com|jobs\.personio\.(?:de|com)))[^\s"'<>)\]]*/gi;

/** Every company board linked from a page, a feed or an AI's answer. */
export function boardLinks(text: string): BoardRef[] {
  const out = new Map<string, BoardRef>();
  for (const [link] of decodeEntities(text).matchAll(LINK)) {
    const ref = parseBoardUrl(link.replace(/\\\//g, '/').replace(/\\.*$/, ''));
    if (ref) out.set(boardId(ref), ref);
  }
  return [...out.values()];
}

// ---------- reading a board ----------

const iso = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' ? Date.parse(v.replace(/ UTC$/, 'Z').replace(/^(\d{4}-\d\d-\d\d) (\d)/, '$1T$2')) || undefined : undefined);
const short = (html: unknown) => htmlToText(decodeEntities(String(html || ''))).slice(0, 400) || undefined;
const join = (...parts: (string | undefined | null)[]) => Array.from(new Set(parts.filter((p): p is string => !!p?.trim()))).join(', ');
const tag = (xml: string, name: string) => decodeEntities((xml.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`))?.[1] || '').replace(/^\s*<!\[CDATA\[|\]\]>\s*$/g, '')).trim();

type Role = Pick<RawJob, 'title' | 'location' | 'remote' | 'url' | 'postedAt' | 'snippet'> & { id: string; company?: string };

const SYSTEMS: Record<BoardAts, { url: (slug: string) => string; read: (text: string) => Role[] | null }> = {
  greenhouse: {
    url: (s) => `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(s)}/jobs`,
    read: (t) => JSON.parse(t).jobs?.map((j: any) => ({ id: String(j.id), title: j.title, company: j.company_name, location: j.location?.name || '', remote: /remote/i.test(j.location?.name || ''), url: j.absolute_url, postedAt: iso(j.first_published || j.updated_at) })) ?? null,
  },
  lever: {
    url: (s) => `https://api.lever.co/v0/postings/${encodeURIComponent(s)}?mode=json`,
    read: (t) => {
      const list = JSON.parse(t);
      return Array.isArray(list)
        ? list.map((j: any) => ({ id: String(j.id), title: j.text, location: (j.categories?.allLocations?.length ? j.categories.allLocations : [j.categories?.location || '']).slice(0, 4).join('; '), remote: j.workplaceType === 'remote' || /remote/i.test(j.categories?.location || ''), url: j.hostedUrl, postedAt: iso(j.createdAt), snippet: short(j.descriptionPlain) }))
        : null;
    },
  },
  ashby: {
    url: (s) => `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(s)}`,
    read: (t) =>
      JSON.parse(t).jobs
        ?.filter((j: any) => j.isListed !== false)
        .map((j: any) => ({ id: String(j.id), title: j.title, location: [j.location, ...(j.secondaryLocations || []).map((l: any) => l.location)].filter(Boolean).slice(0, 4).join('; '), remote: Boolean(j.isRemote) || j.workplaceType === 'Remote', url: j.jobUrl, postedAt: iso(j.publishedAt), snippet: short(j.descriptionPlain) })) ?? null,
  },
  recruitee: {
    url: (s) => `https://${s}.recruitee.com/api/offers/`,
    read: (t) => JSON.parse(t).offers?.map((j: any) => ({ id: String(j.id), title: j.title, company: j.company_name, location: join(j.city, j.country) || j.location || '', remote: Boolean(j.remote), url: j.careers_url, postedAt: iso(j.published_at), snippet: short(j.description) })) ?? null,
  },
  workable: {
    url: (s) => `https://apply.workable.com/api/v1/widget/accounts/${encodeURIComponent(s)}`,
    read: (t) => {
      const d = JSON.parse(t);
      return d.jobs?.map((j: any) => ({ id: j.shortcode, title: j.title, company: d.name, location: join(j.city, j.country), remote: Boolean(j.telecommuting), url: j.url, postedAt: iso(j.published_on) })) ?? null;
    },
  },
  smartrecruiters: {
    url: (s) => `https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(s)}/postings?limit=100`,
    read: (t) => JSON.parse(t).content?.map((j: any) => ({ id: String(j.id), title: j.name, company: j.company?.name, location: j.location?.country === 'in' ? join(j.location.city, 'India') : j.location?.fullLocation || j.location?.city || '', remote: Boolean(j.location?.remote), url: `https://jobs.smartrecruiters.com/${j.company?.identifier}/${j.id}`, postedAt: iso(j.releasedDate) })) ?? null,
  },
  personio: {
    url: (s) => `https://${s}.jobs.personio.de/xml`,
    read: (t) => (/<workzag-jobs|<position/.test(t) ? (t.match(/<position>[\s\S]*?<\/position>/g) || []).map((x) => ({ id: tag(x, 'id'), title: tag(x, 'name'), company: tag(x, 'subcompany') || undefined, location: tag(x, 'office'), remote: /remote/i.test(tag(x, 'office') + tag(x, 'name')), url: tag(x, 'applyUrl'), postedAt: iso(tag(x, 'createdAt')) })) : null),
  },
  teamtailor: {
    url: (s) => `https://${s}.teamtailor.com/jobs.rss`,
    read: (t) => (/<rss/.test(t) ? (t.match(/<item>[\s\S]*?<\/item>/g) || []).map((x) => ({ id: tag(x, 'guid') || tag(x, 'link'), title: tag(x, 'title'), location: join(tag(x, 'tt:city'), tag(x, 'tt:country')), remote: tag(x, 'remoteStatus') === 'fully', url: tag(x, 'link'), postedAt: iso(tag(x, 'pubDate')), snippet: short(tag(x, 'description')) })) : null),
  },
};

const titled = (slug: string) => slug.replace(/[-_.]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

/** Every open role on a company's board. Null when there is no such board. Throws when it can't be asked right now. */
export async function readBoard(ref: BoardRef, host: Pick<SearchHost, 'fetchText'>, name?: string): Promise<RawJob[] | null> {
  const system = SYSTEMS[ref.ats];
  const res = await host.fetchText(system.url(ref.slug), { credentials: 'omit' });
  if (res.status === 404 || res.status === 410 || res.status === 422) return null;
  if (!res.ok) throw new Error(`${ref.ats} answered ${res.status}`);
  let roles: Role[] | null;
  try {
    roles = system.read(res.text);
  } catch {
    return null; // a sign-in or marketing page instead of a board
  }
  return (
    roles
      ?.filter((r) => r.title && /^https:/.test(r.url || ''))
      .map(({ id, company, ...r }) => {
        const by = name || company?.trim() || titled(ref.slug);
        return { source: 'boards' as const, sourceId: `${boardId(ref)}:${id}`, sourceLabel: `${by}’s own board`, ...r, title: r.title.trim(), company: by, tags: [], applyVia: 'ats' as const };
      }) ?? null
  );
}

// ---------- the list, and how it grows ----------

/** Adds companies whose board was linked somewhere. Returns the ones Hirivo didn't know. */
export async function learnBoards(found: (BoardRef & { name?: string })[], seenIn: string, now = Date.now()): Promise<CompanyBoard[]> {
  const unique = new Map(found.map((f) => [boardId(f), f]));
  if (!unique.size) return [];
  return db.transaction('rw', db.boards, async () => {
    const known = new Set(await db.boards.toCollection().primaryKeys());
    const rows = [...unique].filter(([id]) => !known.has(id)).slice(0, Math.max(0, MAX_BOARDS - known.size)).map(([id, f]): CompanyBoard => ({ id, ats: f.ats, slug: f.slug, name: f.name, seenIn, addedAt: now, misses: 0, hits: 0 }));
    await db.boards.bulkPut(rows);
    return rows;
  });
}

/** From the jobs a site returned: keep the boards of companies someone in India can work for. */
export const learnFromJobs = (jobs: RawJob[]) => {
  const byLabel = new Map<string, (BoardRef & { name?: string })[]>();
  for (const j of jobs) {
    const ref = parseBoardUrl(j.url);
    if (ref && regionOf(j).openTo !== 'limited') byLabel.set(j.sourceLabel, [...(byLabel.get(j.sourceLabel) || []), { ...ref, name: j.company }]);
  }
  return Promise.all([...byLabel].map(([label, refs]) => learnBoards(refs, label)));
};

async function check(board: CompanyBoard, host: SearchHost, p: MatchProfile, now: number): Promise<void> {
  try {
    const roles = await readBoard(board, host, board.name);
    // Kept: what someone in India could take. Which of those fit the user is decided on each search.
    const jobs = (roles || []).filter((r) => regionOf(r).openTo !== 'limited').slice(0, 200);
    await db.boards.put({ ...board, name: board.name || roles?.[0]?.company, checkedAt: now, misses: roles ? 0 : board.misses + 1, hits: jobs.filter((j) => scoreJob(j, p, now)).length, jobs });
  } catch {
    // No answer now: keep what is known, and let the other companies go first next time.
    await db.boards.update(board.id, { checkedAt: now - EVERY + 3 * HOUR });
  }
}

/** Reads boards a few at a time, for as long as the search can wait. */
export async function readBoards(boards: CompanyBoard[], host: SearchHost, p: MatchProfile, budgetMs = BUDGET_MS): Promise<void> {
  const until = Date.now() + budgetMs;
  const queue = [...boards];
  await Promise.all(
    Array.from({ length: LANES }, async () => {
      for (let b = queue.shift(); b && Date.now() < until; b = queue.shift()) await check(b, host, p, Date.now());
    })
  );
}

const fitting = (boards: CompanyBoard[], p: MatchProfile) => boards.flatMap((b) => b.jobs || []).filter((j) => scoreJob(j, p));

/** The source: reads the boards that are due and returns every role on any known board that fits. */
export async function searchCompanyBoards(p: MatchProfile, host: SearchHost, now = Date.now()): Promise<RawJob[]> {
  await learnBoards(SEED_BOARDS.map(([ats, slug, name]) => ({ ats, slug, name })), 'Hirivo’s list');
  const due = (await db.boards.toArray())
    .filter((b) => now - (b.checkedAt ?? 0) > (b.misses >= 3 ? 30 * 24 * HOUR : EVERY))
    // Boards that had something for this user first, then new ones, then whoever has waited longest.
    .sort((a, b) => b.hits - a.hits || Number(!!a.checkedAt) - Number(!!b.checkedAt) || (a.checkedAt ?? 0) - (b.checkedAt ?? 0));
  await readBoards(due.slice(0, PER_RUN), host, p);
  return fitting(await db.boards.toArray(), p);
}

/** Reads companies just learned from a post or article right away, instead of on the next round. */
export async function jobsAtNewCompanies(added: CompanyBoard[], host: SearchHost, p: MatchProfile): Promise<RawJob[]> {
  const some = added.slice(0, 40);
  await readBoards(some, host, p, 45_000);
  return fitting((await db.boards.bulkGet(some.map((b) => b.id))).filter((b): b is CompanyBoard => !!b), p);
}
