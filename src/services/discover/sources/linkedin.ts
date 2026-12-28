// LinkedIn job search, read logged-out through its public "guest" endpoint (the one its own
// logged-out search page uses). Fetched with credentials omitted, so the user's LinkedIn account
// is never involved. Paced, and stops at the first block response.
import type { MatchProfile, RawJob, SearchHost } from '../types';
import { SourceBlocked } from '../types';
import { linkedInProfileUrl } from '../../contacts/linkedinPeople';
import { companyPageUrl } from '../../linkedinCompany';
import { INTERN_WORDS, parsePostedDate, sleep } from './common';

const BASE = 'https://www.linkedin.com/jobs-guest/jobs/api/seeMoreJobPostings/search';

export function linkedInSearchUrl(p: MatchProfile, keywords: string, start = 0): string {
  const s = p.search;
  const q = new URLSearchParams({ keywords, start: String(start) });
  if (s.scope === 'radius' && p.center) {
    q.set('location', `${p.center.name}, ${p.center.country}`);
    q.set('distance', String(Math.max(5, Math.round(s.radiusKm * 0.621)))); // LinkedIn takes miles
  } else q.set('location', s.scope === 'remote' ? 'Worldwide' : 'India');
  q.set('f_TPR', `r${(p.onlyNew ? 1 : s.postedWithinDays) * 86400}`);
  // Asked for separately when the user wants both, so each card is known to be one or the other.
  const intern = s.jobType === 'both' ? INTERN_WORDS.test(keywords) : s.jobType === 'internship';
  q.set('f_JT', intern ? 'I' : 'F');
  const modes = s.scope === 'remote' ? ['remote'] : s.workModes;
  q.set('f_WT', modes.map((m) => ({ onsite: '1', remote: '2', hybrid: '3' })[m]).join(','));
  const exp = { fresher: '1,2', '0-2': '2', '2-5': '3,4', '5+': '4,5' }[s.experience];
  if (exp && !intern) q.set('f_E', exp);
  return `${BASE}?${q}`;
}

/** Job cards from the guest endpoint's HTML. */
export function parseLinkedInCards(html: string, now = Date.now()): RawJob[] {
  const doc = new DOMParser().parseFromString(`<ul>${html}</ul>`, 'text/html');
  const out: RawJob[] = [];
  for (const card of Array.from(doc.querySelectorAll('[data-entity-urn*="jobPosting"]'))) {
    const id = card.getAttribute('data-entity-urn')!.split(':').pop()!;
    const text = (sel: string) => (card.querySelector(sel)?.textContent || '').replace(/\s+/g, ' ').trim();
    const title = text('.base-search-card__title');
    const company = text('.base-search-card__subtitle').replace(/,$/, '');
    const location = text('.job-search-card__location');
    const time = card.querySelector('time');
    // The relative text ("3 hours ago") is more precise than the date-only datetime attribute.
    const postedAt = parsePostedDate(time?.textContent?.trim(), now) ?? (time?.getAttribute('datetime') ? Date.parse(time.getAttribute('datetime')!) : undefined);
    if (!id || !title) continue;
    out.push({
      source: 'linkedin',
      sourceId: id,
      sourceLabel: 'LinkedIn',
      title,
      company,
      location,
      remote: /remote/i.test(location),
      url: `https://www.linkedin.com/jobs/view/${id}/`,
      postedAt,
      salary: text('.job-search-card__salary-info') || undefined,
      tags: [],
      internship: INTERN_WORDS.test(title) || undefined,
      applyVia: 'linkedin',
    });
  }
  return out;
}

/** Pages read per search: enough for a few hundred postings, slow enough to be a polite reader. */
export const LINKEDIN_PAGES = 26;

/**
 * LinkedIn shows signed-out visitors only part of a long list, so the same roles are asked for by
 * several names. Page one of every name comes first, then page two; a name is dropped once a page
 * brings nothing new. When LinkedIn says to slow down it waits once, then stops for this search.
 */
export async function searchLinkedIn(p: MatchProfile, host: SearchHost, { pauseMs = 2500, backoffMs = 20_000, onLimit }: { pauseMs?: number; backoffMs?: number; onLimit?: () => void } = {}): Promise<RawJob[]> {
  const found = new Map<string, RawJob>();
  // Cards name only the city, even for a search LinkedIn limited to remote jobs.
  const remoteOnly = p.search.scope === 'remote' || p.search.workModes.every((m) => m === 'remote');
  let names = [...new Set([...p.queries, ...(p.moreQueries || [])])].slice(0, 8);
  let waited = false;
  let pages = 0;
  for (let start = 0; names.length && start < 100; start += 10) {
    const more: string[] = [];
    for (const keywords of names) {
      if (pages >= LINKEDIN_PAGES) return [...found.values()];
      if (pages++) await sleep(pauseMs);
      const url = linkedInSearchUrl(p, keywords, start);
      let res = await host.fetchText(url, { credentials: 'omit' });
      if ((res.status === 429 || res.status === 999) && !waited) {
        waited = true;
        await sleep(backoffMs);
        res = await host.fetchText(url, { credentials: 'omit' });
      }
      if (res.status === 429 || res.status === 999) {
        onLimit?.();
        if (found.size) return [...found.values()]; // keep what was already found
        throw new SourceBlocked('LinkedIn is limiting requests from this connection; it will retry later.');
      }
      if (!res.ok) continue;
      const before = found.size;
      for (const j of parseLinkedInCards(res.text))
        if (!found.has(j.sourceId))
          found.set(j.sourceId, { ...j, ...(p.search.jobType === 'internship' || (p.search.jobType === 'both' && INTERN_WORDS.test(keywords)) ? { internship: true } : {}), ...(remoteOnly && !j.remote ? { remote: true, location: `Remote (${j.location})` } : {}) });
      if (found.size > before) more.push(keywords);
    }
    names = more;
  }
  return [...found.values()];
}

/** The LinkedIn job id in a job URL (/jobs/view/…-4482743503, ?currentJobId=4482743503). */
export function linkedInJobId(url: string): string | undefined {
  try {
    const u = new URL(url);
    if (!/(^|\.)linkedin\.com$/.test(u.hostname)) return undefined;
    return u.searchParams.get('currentJobId') || u.pathname.match(/\/jobs\/view\/(?:[^/]*-)?(\d{6,})/)?.[1] || u.pathname.match(/jobPosting\/(\d+)/)?.[1];
  } catch {
    return undefined;
  }
}

/** The company's own form. LinkedIn keeps the address in an HTML comment, wrapped in its redirect. */
function externalApplyUrl(el: Element | null): string | undefined {
  const raw = el?.innerHTML.match(/https?:[^"\s]+/)?.[0]?.replace(/&amp;/g, '&');
  if (!raw) return undefined;
  try {
    const u = new URL(raw);
    const target = /(^|\.)linkedin\.com$/.test(u.hostname) ? u.searchParams.get('url') : raw;
    return target && /^https?:\/\//.test(target) ? target : undefined;
  } catch {
    return undefined;
  }
}

/** Title, company, place and description from LinkedIn's logged-out job page. */
export function parseLinkedInPosting(html: string, now = Date.now()) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const text = (sel: string) => doc.querySelector(sel)?.textContent?.replace(/\s+/g, ' ').trim() || '';
  const title = text('.top-card-layout__title, .topcard__title');
  const company = text('.topcard__org-name-link').replace(/[,\s]+$/, '');
  if (!title || !company) return null;
  const markup = doc.querySelector('.show-more-less-html__markup');
  markup?.querySelectorAll('br').forEach((br) => br.replaceWith('\n'));
  markup?.querySelectorAll('li, p, div').forEach((e) => e.append('\n')); // or one bullet runs into the next
  const posted = parsePostedDate(text('.posted-time-ago__text'), now);
  const criteria = Object.fromEntries(
    Array.from(doc.querySelectorAll('.description__job-criteria-item')).map((li) => [li.querySelector('h3')?.textContent?.trim().toLowerCase() || '', li.querySelector('span')?.textContent?.trim() || ''])
  );
  const hirer = doc.querySelector('.message-the-recruiter');
  const posterName = hirer?.querySelector('.base-main-card__title')?.textContent?.replace(/\s+/g, ' ').trim();
  const applicants = text('.num-applicants__caption, .num-applicants__figure');
  return {
    poster: posterName
      ? { name: posterName, role: hirer?.querySelector('.base-main-card__subtitle')?.textContent?.replace(/\s+/g, ' ').trim() || undefined, profileUrl: linkedInProfileUrl(hirer?.querySelector('a[href*="/in/"]')?.getAttribute('href') || '') }
      : undefined,
    companyUrl: companyPageUrl(doc.querySelector('.topcard__org-name-link')?.getAttribute('href') || undefined),
    applyUrl: externalApplyUrl(doc.querySelector('#applyUrl')),
    // Signed out, LinkedIn says only whether Apply leaves for the company's site, not where to.
    easyApply: /apply-link-offsite/.test(html) ? false : /apply-link-onsite/.test(html) ? true : undefined,
    applicants: /\d/.test(applicants) ? applicants : undefined,
    seniority: criteria['seniority level'] || undefined,
    employment: criteria['employment type'] || undefined,
    industry: criteria.industries || undefined,
    title,
    company,
    location: text('.topcard__flavor--bullet'),
    description: (markup?.textContent || '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, 12000),
    postedAt: posted ? new Date(posted).toISOString() : undefined,
    internship: /internship/i.test(criteria['employment type'] || ''),
  };
}

/** Reads a LinkedIn job logged-out (credentials omitted): the user's account is never used. */
export async function linkedInPosting(url: string) {
  const id = linkedInJobId(url);
  if (!id) return null;
  const res = await fetch(`https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/${id}`, { credentials: 'omit' });
  if (res.status === 429 || res.status === 999) throw new SourceBlocked('LinkedIn is limiting requests from this connection; try again later.');
  return res.ok ? parseLinkedInPosting(await res.text()) : null;
}

/** The same search on LinkedIn itself, for the user to open. */
export function linkedInJobsPage(p: MatchProfile): string {
  const q = new URL(linkedInSearchUrl(p, p.queries[0] || '')).searchParams;
  q.delete('start');
  return `https://www.linkedin.com/jobs/search/?${q}`;
}
