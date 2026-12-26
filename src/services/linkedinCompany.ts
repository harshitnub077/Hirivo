// A company's public LinkedIn page, the one anyone sees without signing in: website, size, head
// office, a few people and its latest posts with their links. Read for companies in the user's
// matches, one at a time, with credentials omitted, so the user's account is never involved.
import { db, type CompanyPage, type CompanyPost } from '../db';
import { linkedInProfileUrl } from './contacts/linkedinPeople';
import { sleep } from './discover/sources/common';
import { SourceBlocked } from './discover/types';
import { cleanTargets, titleHasTarget } from './targets';

const WEEK = 7 * 86_400_000;

// An opening, not advice about hiring: "Recruiters and hiring teams read your GitHub" isn't one.
const OPENING = /\b(?:we(?:'|’)?re|we are|are|is|now|currently|actively|urgently)\s+(?:\w+\s+)?hiring\b(?! (?:teams?|managers?|process))|\bhiring\s*(?::|for\b|an?\b|now\b|alert\b|\d)|\bwe(?:'|’)?(?:re| are) looking for\b|\b(?:job|internship|open|current) (?:openings?|positions?|vacanc\w+)\b|\bjoin our team\b/i;

/** One address per company page, whatever country host or tracking the link came with. */
export function companyPageUrl(href: string | undefined): string | undefined {
  const slug = href?.match(/linkedin\.com\/(company|school)\/([^/?#]+)/i);
  return slug ? `https://www.linkedin.com/${slug[1].toLowerCase()}/${slug[2].toLowerCase()}/` : undefined;
}

const tidy = (s: string | null | undefined) => (s || '').replace(/\s+/g, ' ').trim();

export function parseCompanyPage(html: string, url: string, now = Date.now()): CompanyPage | null {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const about = (key: string) => tidy(doc.querySelector(`[data-test-id="about-us__${key}"] dd`)?.textContent) || undefined;
  const graph: any[] = [];
  for (const s of Array.from(doc.querySelectorAll('script[type="application/ld+json"]'))) {
    try {
      const data = JSON.parse(s.textContent || '');
      graph.push(...(Array.isArray(data['@graph']) ? data['@graph'] : [data]));
    } catch {
      /* not ours to fix */
    }
  }
  const org = graph.find((x) => x?.['@type'] === 'Organization');
  const name = tidy(org?.name) || tidy(doc.querySelector('.top-card-layout__title')?.textContent);
  if (!name) return null; // a sign-in page, not the company

  const site = doc.querySelector('[data-test-id="about-us__website"] a')?.getAttribute('href') || '';
  let website: string | undefined;
  try {
    const u = new URL(site);
    website = u.searchParams.get('url') || (/(^|\.)linkedin\.com$/.test(u.hostname) ? undefined : site) || undefined;
    if (website && !/^https?:\/\//.test(website)) website = undefined;
  } catch {
    /* no website given */
  }

  const people = new Map<string, CompanyPage['people'][number]>();
  // Only the "Employees at" list: links elsewhere are people who liked or are mentioned in a post.
  for (const a of Array.from(doc.querySelectorAll('a[data-tracking-control-name="org-employees"][href*="/in/"]'))) {
    const profileUrl = linkedInProfileUrl(a.getAttribute('href') || '');
    const person = tidy(a.querySelector('.base-main-card__title')?.textContent);
    if (profileUrl && person && !/^linkedin member$/i.test(person)) people.set(profileUrl, { name: person, role: tidy(a.querySelector('.base-main-card__subtitle')?.textContent) || undefined, profileUrl });
  }

  const posts: CompanyPost[] = graph
    .filter((x) => x?.['@type'] === 'SocialMediaPosting' || x?.['@type'] === 'DiscussionForumPosting')
    .map((x) => ({ url: String(x.mainEntityOfPage?.['@id'] || x.mainEntityOfPage || x.url || ''), text: String(x.text || x.articleBody || '').trim().slice(0, 1500), at: Date.parse(x.datePublished) || undefined }))
    .filter((p) => /^https:\/\/[a-z]*\.?linkedin\.com\//.test(p.url) && p.text)
    .map((p) => ({ ...p, hiring: OPENING.test(p.text) }));

  return {
    id: url,
    name,
    website,
    industry: about('industry'),
    size: about('size'),
    headquarters: about('headquarters'),
    founded: about('foundedOn'),
    type: about('organizationType'),
    about: tidy(org?.description || doc.querySelector('[data-test-id="about-us__description"]')?.textContent).slice(0, 1200) || undefined,
    people: [...people.values()],
    posts,
    readAt: now,
  };
}

/** The page from this week's copy, or read now. Undefined when LinkedIn doesn't show it signed out. */
export async function companyPage(href: string | undefined): Promise<CompanyPage | undefined> {
  const url = companyPageUrl(href);
  if (!url) return undefined;
  const saved = await db.companyPages.get(url);
  if (saved && Date.now() - saved.readAt < WEEK) return saved;
  const res = await fetch(url, { credentials: 'omit' });
  if (res.status === 429 || res.status === 999) throw new SourceBlocked('LinkedIn is limiting requests from this connection; try again later.');
  const page = res.ok ? parseCompanyPage(await res.text(), url) : null;
  if (page) await db.companyPages.put(page);
  return page ?? saved;
}

/** Hiring posts by companies in the user's matches that fit the roles they want, newest first. */
export function relevantPosts(pages: CompanyPage[], targets: string[], now = Date.now()): (CompanyPost & { company: string })[] {
  const wanted = cleanTargets(targets);
  return pages
    .flatMap((c) => c.posts.map((p) => ({ ...p, company: c.name })))
    .filter((p) => p.hiring && (!p.at || now - p.at < 45 * 86_400_000) && (!wanted.length || /\bintern(?:ship)?s?\b/i.test(p.text) || wanted.some((t) => titleHasTarget(p.text, t))))
    .sort((a, b) => (b.at || 0) - (a.at || 0));
}

/** Reads the companies behind the best LinkedIn matches, a few seconds apart. Stops when LinkedIn says so. */
export async function readTopCompanies({ max = 15, pauseMs = 3000 } = {}): Promise<number> {
  const jobs = (await db.discovered.where('status').anyOf('new', 'saved').toArray()).filter((j) => j.posting?.companyUrl && j.scamLevel !== 'risk').sort((a, b) => b.score - a.score);
  const known = new Map((await db.companyPages.toArray()).map((c) => [c.id, c.readAt]));
  const urls = [...new Set(jobs.map((j) => companyPageUrl(j.posting!.companyUrl)!))].filter((u) => u && Date.now() - (known.get(u) || 0) >= WEEK).slice(0, max);
  let read = 0;
  for (const url of urls) {
    if (read) await sleep(pauseMs);
    try {
      if (await companyPage(url)) read++;
    } catch {
      break;
    }
  }
  return read;
}
