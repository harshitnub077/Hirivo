// A job found on LinkedIn, Naukri, Indeed or another portal is often also on the company's own
// hiring system or careers page, where Hirivo can fill in the form. This finds that copy: the link in
// the posting, the company's likely board names, then its website, always matching the role title.
import { db, type BoardAts } from '../../db';
import { boardLinks, learnBoards, readBoard } from '../companyBoards';
import { registrableDomain } from '../companyDomain';
import { companyKey } from '../companyName';
import { decodeEntities } from '../discover/hn';
import { browserSearchHost } from '../discover/host';
import type { SearchHost } from '../discover/types';
import { fetchText } from '../siteAccess';
import { canApplyAt } from './hosts';

const SUFFIX = /\b(?:private|pvt|limited|ltd|llp|inc|incorporated|corp(?:oration)?|co|company|technologies|technology|tech|labs?|software|solutions|services|systems|india|global|group|hq)\b\.?/gi;

/** Board names a company is likely to use: "Acme Labs Pvt Ltd" → acmelabs, acme-labs, acme. */
export function boardSlugs(company: string): string[] {
  const base = company.toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
  const core = base.replace(SUFFIX, ' ').replace(/\s+/g, ' ').trim();
  const out = [base.replace(/ /g, ''), base.replace(/ /g, '-'), core.replace(/ /g, ''), core.replace(/ /g, '-'), core.split(' ')[0]];
  return Array.from(new Set(out.filter((s) => s.length >= 2))).slice(0, 4);
}

const LEVEL_NOISE = /\b(?:i{1,3}|iv|[1-4]|sr|jr|remote|hybrid|onsite|on-site|in-office|full[- ]?time|part[- ]?time|immediate joiner|urgent(?:ly)? hiring|fresher|freshers)\b/g;
const words = (t: string) =>
  t
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    .replace(/\b(?:sde|swe)\b/g, 'software engineer')
    .replace(/\binternship\b/g, 'intern')
    .replace(LEVEL_NOISE, ' ')
    .split(/[^a-z0-9+#]+/)
    .filter((w) => w.length > 1 && !/^(?:at|in|for|the|and|of|with|to|a|an)$/.test(w));

/** Whether two postings' titles name the same role ("SDE Intern" ≈ "Software Engineer Intern"). */
export function sameRole(a: string, b: string): boolean {
  const x = new Set(words(a));
  const y = new Set(words(b));
  if (!x.size || !y.size) return false;
  const shared = [...x].filter((w) => y.has(w)).length;
  // Both intern or both not: an internship and a full-time role are different jobs.
  if (x.has('intern') !== y.has('intern')) return false;
  return shared / Math.min(x.size, y.size) >= 0.8 && shared / Math.max(x.size, y.size) >= 0.5;
}

/** How alike two titles are, for choosing between "ML Intern, PhD" and "ML Intern, Master's". */
function likeness(a: string, b: string): number {
  const plain = (t: string) => new Set(t.toLowerCase().replace(/\binternship\b/g, 'intern').match(/[a-z0-9+#]+/g) || []);
  const [x, y] = [plain(a), plain(b)];
  const shared = [...x].filter((w) => y.has(w)).length;
  return shared / (x.size + y.size - shared || 1);
}
/** The opening that is this job. When several could be, the one whose title is closest, and none when it's a toss-up between different ones. */
export function bestMatch<T extends { title: string; url: string }>(roles: T[], title: string): T | undefined {
  const near = roles.filter((r) => sameRole(r.title, title)).map((r) => ({ r, like: likeness(r.title, title) })).sort((a, b) => b.like - a.like);
  if (near.length > 1 && near[0].like < 1 && near[0].like === near[1].like && near[0].r.title !== near[1].r.title) return undefined;
  return near[0]?.r;
}
/** Greenhouse companies often show the job on their own site; the form itself is always on Greenhouse. */
const formUrl = (ref: { ats: BoardAts; slug: string }, role: { url: string; sourceId?: string }) => (ref.ats === 'greenhouse' && role.sourceId ? `https://job-boards.greenhouse.io/${ref.slug}/jobs/${role.sourceId.split(':').pop()}` : role.url);

export interface ResolvedPosting {
  ats: BoardAts;
  slug: string;
  url: string;
  title: string;
}

type Reader = Pick<SearchHost, 'fetchText'>;
const plainReader: Reader = { fetchText: (url) => fetchText(url) };
const reader = (): Reader => browserSearchHost() ?? plainReader;

const bare = (name: string) => companyKey(name.replace(SUFFIX, ' ')) || companyKey(name);
/** A board called "blue" may be anyone's. Its own name for the company has to be this one. */
const sameCompany = (theirs: string, ours: string) => companyKey(theirs) === companyKey(ours) || bare(theirs) === bare(ours);

/** Hiring systems with a public list of a company's openings, the ones most startups use first. */
const TRY: BoardAts[][] = [['greenhouse', 'lever', 'ashby'], ['workable', 'smartrecruiters', 'recruitee', 'teamtailor', 'personio']];

/** The same job on the company's own board, or null: boards already known for it, then its likely board names. */
export async function resolveCompanyPosting(company: string, title: string): Promise<ResolvedPosting | null> {
  const host = reader();
  const known = (await db.boards.toArray()).filter((b) => b.name && companyKey(b.name) === companyKey(company));
  for (const { ats, slug, name } of known) {
    const match = bestMatch((await readBoard({ ats, slug }, host, name).catch(() => null)) || [], title);
    if (match) return { ats, slug, url: formUrl({ ats, slug }, match), title: match.title };
  }
  for (const systems of TRY) {
    for (const slug of boardSlugs(company)) {
      const boards = await Promise.all(systems.map(async (ats) => ({ ats, roles: await readBoard({ ats, slug }, host).catch(() => null) })));
      const theirs = boards.filter((b) => b.roles?.length && sameCompany(b.roles[0].company, company));
      for (const { ats, roles } of theirs) {
        const match = bestMatch(roles!, title);
        if (match) return { ats, slug, url: formUrl({ ats, slug }, match), title: match.title };
      }
      if (theirs.length) return null; // this is their board, and the job isn't on it
    }
  }
  return null;
}

// ---------- when the board can't be guessed: the posting's own links, and the company's website ----------

const CAREERS = /\b(?:careers?|jobs?|join(?:[- ]us| our team)?|work[- ](?:with|at|for)[- ]us|open(?:ings|[- ](?:positions|roles))|we(?:['’]|&#39;)?re hiring|hiring|vacanc(?:y|ies)|internships?)\b/i;

interface Link {
  url: string;
  text: string;
}
function linksIn(html: string, base: string): Link[] {
  return [...html.matchAll(/<a\b[^>]*?href\s*=\s*["']([^"'#]+)[^>]*>([\s\S]*?)<\/a>/gi)].flatMap(([, href, inner]) => {
    try {
      const u = new URL(decodeEntities(href), base);
      return u.protocol === 'https:' ? [{ url: u.href, text: decodeEntities(inner.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim() }] : [];
    } catch {
      return [];
    }
  });
}

/** This job among the company boards a page links to. */
async function onLinkedBoards(page: string, title: string, company: string, host: Reader): Promise<string | undefined> {
  const refs = boardLinks(page).slice(0, 4);
  if (refs.length) await learnBoards(refs.slice(0, 1).map((r) => ({ ...r, name: company })), `${company}’s website`).catch(() => undefined);
  for (const ref of refs) {
    const match = bestMatch((await readBoard(ref, host).catch(() => null)) || [], title);
    if (match) return formUrl(ref, match);
  }
  return undefined;
}

/** The job on the company's own careers page: its hiring system, or a page of its own for this job. */
async function onWebsite(website: string, title: string, company: string, host: Reader): Promise<string | undefined> {
  const home = await fetchText(website.startsWith('http') ? website : `https://${website}`, { timeoutMs: 8000, maxChars: 800_000 });
  if (!home.ok) return undefined;
  const direct = await onLinkedBoards(home.text, title, company, host);
  if (direct) return direct;
  const site = registrableDomain(new URL(home.url).hostname);
  const theirs = linksIn(home.text, home.url).filter((l) => (CAREERS.test(l.text) || CAREERS.test(new URL(l.url).pathname.replace(/[-_/]+/g, ' '))) && registrableDomain(new URL(l.url).hostname) === site);
  const pages = Array.from(new Set([...theirs.map((l) => l.url), new URL('/careers', home.url).href])).slice(0, 3);
  for (const url of pages) {
    const page = await fetchText(url, { timeoutMs: 8000, maxChars: 800_000 });
    if (!page.ok) continue;
    const found = await onLinkedBoards(page.text, title, company, host);
    if (found) return found;
    const own = bestMatch(linksIn(page.text, page.url).filter((l) => l.text.length < 140 && canApplyAt(l.url, true)).map((l) => ({ title: l.text, url: l.url })), title);
    if (own) return own.url;
  }
  return undefined;
}

export interface OwnForm {
  url: string;
  how: string; // for the job's log
}

/**
 * Where a job seen on LinkedIn (or another portal) can really be applied for: the form the posting
 * links to, a link in its text, the company's own board, or its careers page. Null when the portal
 * is the only way in.
 */
export async function findOwnForm(job: { company: string; title: string; description?: string; applyUrl?: string; website?: string }, canRead: boolean): Promise<OwnForm | null> {
  if (job.applyUrl && canApplyAt(job.applyUrl, canRead)) return { url: job.applyUrl, how: 'The posting links to the company’s own form.' };
  const host = reader();
  const text = job.description || '';
  const linked = await onLinkedBoards(text, job.title, job.company, host).catch(() => undefined);
  if (linked) return { url: linked, how: 'The posting’s text links to the company’s own board.' };
  const link = [...text.matchAll(/(.{0,80})(https:\/\/[^\s"'<>)\]]+)/gi)].find(([, before, url]) => /\b(?:apply|form|application|register|fill)\b/i.test(before) && canApplyAt(url, canRead))?.[2];
  if (link) return { url: link.replace(/[.,;]+$/, ''), how: 'The posting’s text links to an application form.' };
  const board = await resolveCompanyPosting(job.company, job.title).catch(() => null);
  if (board) return { url: board.url, how: `Found it on ${job.company}’s own ${board.ats[0].toUpperCase()}${board.ats.slice(1)} board.` };
  if (canRead && job.website) {
    const own = await onWebsite(job.website, job.title, job.company, host).catch(() => undefined);
    if (own) return { url: own, how: `Found it on ${job.company}’s own careers page.` };
  }
  return null;
}
