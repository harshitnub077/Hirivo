// Hiring posts on a LinkedIn page the user has open ("we're hiring an AI intern, mail me at…").
// Read once, on the user's click, from what is already on screen; Hirivo never scrolls, opens,
// likes or messages anything there. The person who wrote the post is the hiring contact.
import { FREE_EMAIL_DOMAINS } from '../scamShield';
import { cleanName, leafLines, linkedInProfileUrl, looksLikeName } from './linkedinPeople';

export interface HiringPost {
  url: string;
  title: string;
  company: string;
  text: string;
  remote: boolean;
  poster: { name: string; role?: string; profileUrl: string; email?: string };
}

/** A post that offers work, not one looking for it. */
export const isHiringPost = (text: string) => HIRING.test(text) && !SEEKING.test(text);

export interface HiringPosts {
  posts: HiringPost[];
  noCompany: number; // hiring posts that don't say which company, so nothing can be checked
}

const BLOCKS = '[data-urn*="urn:li:activity"], [data-id*="urn:li:activity"], .feed-shared-update-v2, [role="listitem"], li.reusable-search__result-container';
const TEXT = '.update-components-text, .feed-shared-update-v2__description, [data-testid="expandable-text-box"], .break-words';
const NOT_AUTHOR = '[class*="components-header"], [class*="comments"]';
const HIRING = /\bhiring\b|\bwe(?:'|’)?(?:re| are) looking for\b|\blooking for (?:an? |\d+ )?(?:[\w/+-]+ ){0,4}(?:interns?|engineers?|developers?)\b|\b(?:internship|job|open) (?:opening|opportunit|position|role)|\bopenings?\b|\bvacanc|\bjoin our team\b/i;
const SEEKING = /#?open\s?to\s?work\b|\bI(?:'|’)?(?:m| am)\s+(?:\w+\s+){0,3}(?:looking|seeking|searching|open)\b|\b(?:seeking|looking for) (?:an? )?(?:new )?(?:internship|job|opportunit)|\b(?:excited|happy|thrilled|glad) to (?:share|announce)[^.\n]{0,80}\b(?:joined|joining|started|starting|selected|completed)\b/i;
const EMAIL = /[a-z0-9._%+-]+@([a-z0-9-]+(?:\.[a-z0-9-]+)+)/gi;
const ROLE = /((?:[\w/&+.-]+[ ]+){0,4})\b(interns?(?:hips?)?|engineers?|developers?|designers?|analysts?|scientists?|researchers?)\b/gi;
const FILLER = /^(?:we|we're|we’re|are|is|am|i|hiring|looking|for|an?|the|our|as|to|of|in|at|and|or|with|join|role|roles|position|paid|unpaid|remote|onsite|hybrid|multiple|new|urgent|urgently|now|this|summer|winter|talented|passionate|motivated|open|opening|opportunity|opportunities|\d+|[-–|:.&/+]+)[:.,!]*$/i;

/** The role a post is about: "We're hiring an AI/ML Intern (Remote)" → "AI/ML Intern". */
export function postRole(text: string): string | undefined {
  for (const m of text.matchAll(ROLE)) {
    const before = m[1].trim().split(/\s+/).filter(Boolean);
    const lastFiller = before.map((w) => FILLER.test(w) || /[.!?:,]$/.test(w)).lastIndexOf(true);
    const words = before.slice(lastFiller + 1);
    const noun = m[2].replace(/internships?|interns/i, 'Intern').replace(/s$/i, '');
    if (words.length) return [...words, noun].map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
  }
  return /\binterns?(?:hip)?\b/i.test(text) ? 'Intern' : undefined;
}

/** The company, from the author's headline ("HR at Acme"), the post, or its work email address. */
export function postCompany(headline: string, text: string, workDomain?: string): string | undefined {
  // A dot belongs to the name only inside a word ("Scale.ai"), never at the end of a sentence.
  const WORD = "[A-Z0-9][\\w&'’-]*(?:\\.\\w+)*";
  const NAME = `(${WORD}(?: (?:${WORD}|(?:&|of|and) ${WORD}))*)`;
  const clean = (s?: string) => s?.replace(/(?:['’]s)?[.,'’-]*$/, '').trim() || undefined;
  return (
    clean(headline.match(new RegExp(`(?:\\bat|@)\\s*${NAME}`))?.[1]) ||
    clean(headline.match(new RegExp(`\\b(?:[Ff]ounder|CEO|CTO|COO)\\b[^|•·]*?(?:,|-|–|\\bof)\\s+${NAME}`))?.[1]) ||
    clean(text.match(new RegExp(`${NAME} is (?:[Hh]iring|HIRING|looking for)`))?.[1]?.replace(/^(?:Our|The|My) .*/, '')) ||
    clean(text.match(new RegExp(`\\b(?:[Hh]iring at|[Jj]oin(?: us at)?|[Tt]eam at|[Ii]ntern(?:ship)? at)\\s+${NAME}`))?.[1]) ||
    (workDomain ? workDomain.split('.')[0].replace(/^./, (c) => c.toUpperCase()) : undefined)
  );
}

export function parseLinkedInPosts(doc: Document): HiringPosts {
  const out: HiringPosts = { posts: [], noCompany: 0 };
  doc.querySelectorAll('br').forEach((br) => br.replaceWith('\n'));
  const blocks = Array.from(doc.querySelectorAll(BLOCKS)).filter((b) => !b.parentElement?.closest(BLOCKS));
  for (const block of blocks) {
    // "Riya likes this" sits above the author; it isn't who wrote the post.
    const author = Array.from(block.querySelectorAll('a[href*="/in/"]')).find((a) => !a.closest(NOT_AUTHOR));
    const profileUrl = author && linkedInProfileUrl(author.getAttribute('href') || '');
    if (!profileUrl) continue; // a company page's post has no person to write to
    const text = (Array.from(block.querySelectorAll(TEXT)).map((e) => e.textContent || '').sort((a, b) => b.length - a.length)[0] || block.textContent || '')
      .replace(/[ \t\u00a0]+/g, ' ').replace(/\s*\n\s*/g, '\n').replace(/\s*…\s*(?:see )?more$/i, '').trim();
    if (text.length < 40 || !HIRING.test(text) || SEEKING.test(text)) continue;

    const body = block.cloneNode(true) as Element;
    body.querySelectorAll(NOT_AUTHOR).forEach((e) => e.remove());
    const lines = leafLines(body);
    const at = lines.findIndex(looksLikeName);
    const name = at >= 0 ? cleanName(lines[at]) : '';
    if (!name) continue;
    const role = lines.slice(at + 1, at + 5).find((l) => cleanName(l) !== name && !/^\d+\s*(?:s|m|h|d|w|mo|yr)\b/i.test(l) && !text.startsWith(l)) || '';
    const email = Array.from(text.matchAll(EMAIL)).map((m) => ({ email: m[0].toLowerCase().replace(/\.$/, ''), domain: m[1].toLowerCase() })).find((e) => !FREE_EMAIL_DOMAINS.includes(e.domain));
    const company = postCompany(role, text, email?.domain);
    const title = postRole(text);
    if (!title) continue;
    if (!company) {
      out.noCompany++;
      continue;
    }
    const id = block.outerHTML.match(/urn:li:activity:(\d+)/)?.[1];
    const url = id ? `https://www.linkedin.com/feed/update/urn:li:activity:${id}/` : `${profileUrl}recent-activity/all/`;
    if (out.posts.some((p) => p.url === url)) continue;
    out.posts.push({ url, title, company, text: text.slice(0, 6000), remote: /\bremote\b|work from home|\bwfh\b/i.test(text), poster: { name, role: role || undefined, profileUrl, email: email?.email } });
  }
  return out;
}

/** A post Hirivo reads differently from a job page: there is no form, only the person who wrote it. */
export const isLinkedInPost = (url: string) => /linkedin\.com\/(?:feed\/update\/|posts\/|in\/[^/]+\/recent-activity)/.test(url);

/** LinkedIn's own search for posts in the last week, which the user opens and asks Hirivo to read. */
export function linkedInPostSearchUrl(role: string): string {
  return `https://www.linkedin.com/search/results/content/?keywords=${encodeURIComponent(`hiring ${role} remote`)}&datePosted=${encodeURIComponent('"past-week"')}&sortBy=${encodeURIComponent('"date_posted"')}`;
}
