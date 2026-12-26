// LinkedIn hiring posts, each with its link. LinkedIn has no public search for posts, so links come
// from a web search: Groq's, with the user's own key, or a results page the user has open. Every link
// is then opened signed out and kept only if the post exists, is recent and is hiring for these roles,
// so a link that was made up or has gone never reaches the list.
import { db, type DiscoveredJob } from '../db';
import { getSettings } from '../db/settings';
import { groqWebSearch } from '../llm/providers/groq';
import { jobIdOf } from './autopilot/queue';
import { linkedInProfileUrl } from './contacts/linkedinPeople';
import { isHiringPost, postCompany, postRole } from './contacts/linkedinPosts';
import { getMatchProfile } from './discover';
import { scoreJob } from './discover/rank';
import { inIndia, regionOf } from './discover/region';
import { sleep } from './discover/sources/common';
import { SourceBlocked, type MatchProfile } from './discover/types';
import { FREE_EMAIL_DOMAINS } from './scamShield';
import { titleHasTarget } from './targets';

export const POST_DAYS = 45;
const HOUR = 3_600_000;
const EVERY = 12 * HOUR; // the free Groq key allows only so much a day, and Hirivo writes with it too

export interface PublicPost {
  url: string;
  author: string;
  authorUrl?: string;
  person: boolean;
  text: string;
  at?: number;
}

/** Links to LinkedIn posts anywhere in a text or page, without tracking, each once. */
export function postLinks(text: string): string[] {
  const plain = text.replace(/\\\//g, '/').replace(/%3A/gi, ':').replace(/%2F/gi, '/');
  const out = new Map<string, string>();
  for (const m of plain.matchAll(/https:\/\/(?:[a-z]{2,3}\.)?linkedin\.com\/posts\/([\w%.~-]+?-(\d{19})-[\w-]{4})(?![\w-])/gi)) out.set(m[2], `https://www.linkedin.com/posts/${m[1]}`);
  return [...out.values()];
}
const activityId = (url: string) => url.match(/-(\d{19})-/)?.[1] ?? url;

export function parsePublicPost(html: string, url: string): PublicPost | null {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  for (const s of Array.from(doc.querySelectorAll('script[type="application/ld+json"]'))) {
    try {
      const d = JSON.parse(s.textContent || '');
      const text = String(d.articleBody || d.text || '').trim();
      if (!/Posting$/.test(d['@type'] || '') || !text || !d.author?.name) continue;
      return { url, author: String(d.author.name).trim(), authorUrl: d.author.url, person: d.author['@type'] === 'Person' || /\/in\//.test(d.author.url || ''), text: text.normalize('NFKC').slice(0, 6000), at: Date.parse(d.datePublished) || undefined };
    } catch {
      /* not this one */
    }
  }
  return null;
}

// Written by whoever is hiring, not by someone passing the opening on.
const FIRST_PERSON = /\b(?:we(?:'|’)?re|we are|I(?:'|’)?m|I am) (?:\w+ )?(?:hiring|looking for|expanding|growing)|\b(?:join|joining) (?:us|our|my)\b|\b(?:our|my) (?:team|startup|company)\b|\bDM me\b|\b(?:write|reach out|send [\w ]{0,30}) to me\b/i;
const NAMED = /(?:^|\n|[.!] )\W*(?:Company|Organi[sz]ation)(?: Name)?\s*[:-]\s*([A-Z0-9][^\n(,|]{1,50}?)(?=\s*(?:[\n(,|]|$|[-–] |\. ))/;
const HIRES = /(?:^|\n|[.!?] )\W*(?:The )?([A-Z][\w&.’'-]*(?: (?:[A-Z&][\w&.’'-]*|of|and)){0,4}) is (?:\w+ )?hiring\b/;
const same = (a: string, b: string) => {
  const [x, y] = [a, b].map((s) => s.toLowerCase().replace(/[^a-z0-9]/g, ''));
  return !!x && !!y && (x.includes(y) || y.includes(x));
};

/** What to keep of a post; null when it isn't a recent opening for these roles. */
export function toPostRow(post: PublicPost, p: MatchProfile, now = Date.now()): DiscoveredJob | null {
  if (!isHiringPost(post.text) || (post.at && now - post.at > POST_DAYS * 24 * HOUR)) return null;
  if (p.targets.length && !p.targets.some((t) => titleHasTarget(post.text, t))) return null;
  if (p.search.jobType === 'internship' && !/\bintern(?:ship)?s?\b|trainee/i.test(post.text)) return null;
  const title = postRole(post.text);
  if (!title) return null;
  const internship = /\bintern(?:ship)?s?\b|trainee/i.test(post.text);
  if (p.search.jobType === 'fulltime' && /\bintern/i.test(title)) return null;
  const emails = [...post.text.matchAll(/[a-z0-9._%+-]+@([a-z0-9-]+(?:\.[a-z0-9-]+)+)/gi)].map((m) => ({ email: m[0].toLowerCase(), domain: m[1].toLowerCase() }));
  const work = emails.find((e) => !FREE_EMAIL_DOMAINS.includes(e.domain));
  const remote = /\bremote\b|work from home|\bwfh\b/i.test(post.text);
  const location = [remote ? 'Remote' : '', inIndia(post.text) ? 'India' : ''].filter(Boolean).join(', ');
  const place = { source: 'posts' as const, location, remote };
  const named = (post.text.match(NAMED)?.[1] || post.text.match(HIRES)?.[1])?.trim();
  const company = named || (post.person ? postCompany('', post.text, work?.domain) || '' : post.author);
  const shared = post.person ? !FIRST_PERSON.test(post.text) : !same(company, post.author);
  const scored = scoreJob({ ...place, sourceId: '', sourceLabel: '', title, company, url: post.url, tags: [], snippet: post.text, internship }, { ...p, targets: [], smallTeamsOnly: false, search: { ...p.search, jobType: 'both', scope: 'remote', noAbroad: undefined, postedWithinDays: 30 } }, now);
  const profileUrl = post.person ? linkedInProfileUrl(post.authorUrl || '') : undefined;
  return {
    id: `posts:${activityId(post.url)}`,
    ...place,
    ...regionOf(place),
    sourceLabel: 'LinkedIn post',
    kind: 'job',
    title,
    company,
    url: post.url,
    postedAt: post.at,
    tags: [],
    internship,
    score: Math.max(50, scored?.score ?? 0),
    matchReasons: scored?.reasons ?? [],
    snippet: post.text.slice(0, 400),
    status: 'new',
    firstSeenAt: now,
    posting: { readAt: now, description: post.text, shared: shared || undefined, poster: { name: post.author, profileUrl, email: work?.email }, companyUrl: post.person || shared ? undefined : post.authorUrl },
  };
}

/** Opens each link signed out, a couple of seconds apart, and saves the ones that are real openings. */
export async function savePosts(links: string[], { status = 'new' as DiscoveredJob['status'], max = 20, pauseMs = 1500 } = {}): Promise<{ saved: number; read: number; blocked: boolean }> {
  const profile = await getMatchProfile();
  const known = new Set((await db.discovered.bulkGet(links.map((l) => `posts:${activityId(l)}`))).filter(Boolean).map((j) => j!.id));
  const out = { saved: 0, read: 0, blocked: false };
  for (const url of links.filter((l) => !known.has(`posts:${activityId(l)}`)).slice(0, max)) {
    if (out.read++) await sleep(pauseMs);
    const res = await fetch(url, { credentials: 'omit' }).catch(() => null);
    if (res && (res.status === 429 || res.status === 999)) {
      out.blocked = true;
      break;
    }
    const post = res?.ok ? parsePublicPost(await res.text(), url) : null;
    const row = post && toPostRow(post, profile);
    if (!row) continue;
    await db.discovered.put({ ...row, status });
    // Kept as a job too, so writing to its author works like any other post the user saved.
    const id = jobIdOf(row.url);
    const previous = await db.jobs.get(id);
    await db.jobs.put({ ...previous, id, url: row.url, title: row.title, company: row.company, location: row.location, description: row.posting!.description, poster: row.posting!.shared ? undefined : row.posting!.poster, analyzedAt: previous?.analyzedAt ?? 0 });
    out.saved++;
  }
  return out;
}

/** Searches the web for posts twice a day with the user's Groq key. Does nothing without one. */
export async function findHiringPosts({ now = Date.now(), pauseMs = 1500 } = {}): Promise<number> {
  const s = await getSettings();
  const key = s.groqApiKey?.trim();
  if (!key) return 0;
  const p = await getMatchProfile();
  const search = JSON.stringify([p.queries, p.search.noAbroad]);
  const last = await db.sourceFetches.get('posts');
  if (last && last.search === search && now - last.fetchedAt < (last.error ? HOUR : EVERY)) return 0;
  try {
    const where = ['in India or remote in India', ...(p.search.noAbroad ? [] : ['remote and open to candidates worldwide'])];
    const month = new Date(now).toLocaleString('en-US', { month: 'long', year: 'numeric' });
    const links: string[] = [];
    for (const w of where)
      links.push(...postLinks(await groqWebSearch(key, `Search the web for public LinkedIn posts (addresses starting with linkedin.com/posts/) from ${month} in which a founder, recruiter or company says they are hiring: ${p.queries.join(', ')}, ${w}. List the full address of each post you found, one per line. Do not list anything you did not find.`)));
    const r = await savePosts([...new Set(links)], { pauseMs });
    if (r.blocked) throw new SourceBlocked('LinkedIn asked Hirivo to slow down while it was opening posts.');
    await db.sourceFetches.put({ id: 'posts', fetchedAt: now, count: r.saved, search });
    return r.saved;
  } catch (err: any) {
    await db.sourceFetches.put({ id: 'posts', fetchedAt: now, count: 0, search, error: err?.message || 'The web search failed.' });
    return 0;
  }
}

/** A Google search for LinkedIn posts from the past week, for the user to open. */
export function postsWebSearchUrl(role: string, abroad: boolean, internship = true): string {
  const what = role.replace(/\bintern(?:ship)?\b/gi, '').trim();
  return `https://www.google.com/search?${new URLSearchParams({ q: `site:linkedin.com/posts hiring "${what}"${internship ? ' intern' : ''} remote${abroad ? ' worldwide' : ' India'}`, tbs: 'qdr:w', num: '30' })}`;
}
export const isPostsWebSearch = (url: string) => /^https:\/\/(?:www\.)?google\.[a-z.]+\/.*linkedin\.com(?:%2F|\/)posts/i.test(url);
