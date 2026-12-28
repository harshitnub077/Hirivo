// Jobs mentioned in posts and articles: Bluesky, Mastodon, Hacker News, Indian fresher-job blogs, and
// a web search with the user's own Groq key. Two uses. A post that plainly names a role, a company and
// a link becomes a match. Everything else only teaches Hirivo which companies have a job board, and
// that board is then read directly, so a wrong or made-up link leads nowhere.
import { db } from '../../../db';
import { getSettings } from '../../../db/settings';
import { groqWebSearch } from '../../../llm/providers/groq';
import { boardLinks, jobsAtNewCompanies, learnBoards } from '../../companyBoards';
import { decodeEntities, htmlToText } from '../hn';
import { scoreJob } from '../rank';
import { SourceBlocked, type MatchProfile, type RawJob, type SearchHost } from '../types';
import { INTERN_WORDS } from './common';
import { feedItems } from './feeds';

const HOUR = 3_600_000;
const ROLE = /engineer|developer|scientist|analyst|designer|research|intern\b|internship|trainee|manager|associate|architect|\b(?:ml|ai|data|software|product|devops|qa)\b/i;

// ---------- posts ----------

const tidy = (s: string) => s.replace(/[\p{Extended_Pictographic}\u200d\ufe0f\u20e3]|[\u{1F1E6}-\u{1F1FF}]/gu, ' ').replace(/\s+/g, ' ').replace(/^[\s|:!–—-]+|[\s|:–—,-]+$/g, '').trim();

/** The role, company and place a post names, only when it says all of it plainly. */
export function readPost(text: string): { title: string; company: string; location: string } | null {
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  const flag = text.match(/(?:📍|🌍|🌎|🌏|🗺️?)\s*([^\n|💼💰🏢⏰]{2,60})/u)?.[1];
  const remote = /\bremote\b/i.test(text);
  for (const line of lines.slice(0, 6)) {
    const t = tidy(tidy(line.replace(/https?:\S+/g, '')).replace(/^(?:new|open|latest|hot)?\s*(?:remote )?(?:role|job|opening|position|internship|hiring(?: alert)?)\s*[:|!]+\s*/i, '').replace(/[.!]?\s*(?:apply|details|more)\b[^.]{0,20}[→>:]?\s*$/i, ''));
    let m = t.match(/^(.{4,110}?)\s+(?:at|@)\s+([A-Z0-9][^·|(,\n]{1,50}?)(?:\s*(?:[·|(,]|\bin(?= [A-Z]))\s*(.{2,50}?)\)?)?[.!]?$/);
    let found = m && { title: m[1], company: m[2], place: m[3] };
    if (!found) {
      m = t.match(/^([A-Z0-9][\w&.’' -]{1,40}?)\s+(?:is|are) (?:now )?hiring\s+(?:for\s+)?(?:an?\s+|our\s+)?(.{4,90}?)(?:\s+(?:in|based in)\s+(.{2,40}?))?[.!]?$/i) || t.match(/^([A-Z0-9][\w&.’' -]{1,40}?)\s+has an?\s+(.{4,90}?)\s+(?:internship\s+)?open(?:,\s*(.{2,50}))?/i);
      found = m && { company: m[1], title: m[2], place: m[3] };
    }
    if (!found || !ROLE.test(found.title) || /^(?:we|they|who|someone|anyone|everyone|nobody|i)$/i.test(found.company)) continue;
    const place = tidy(found.place || flag || '').replace(/^remote(?: in|\s*-)\s+/i, 'Remote, ');
    return { title: tidy(found.title), company: tidy(found.company), location: remote && !/remote/i.test(place) ? `Remote${place ? ` (${place})` : ''}` : place };
  }
  return null;
}

const SHORTENER = /\/\/(?:bit\.ly|t\.co|tinyurl\.com|lnkd\.in|cutt\.ly|rb\.gy|t\.me|wa\.me|chat\.whatsapp\.com)\//i;
function postJob(label: string, id: string, text: string, link: string | undefined, postUrl: string, at: number | undefined): RawJob[] {
  const said = link && /^https:/.test(link) && !SHORTENER.test(link) ? readPost(text) : null;
  if (!said) return [];
  return [{ source: 'web', sourceId: id, sourceLabel: label, sourceUrl: postUrl, ...said, remote: /remote/i.test(said.location), url: link!, postedAt: at, tags: [], snippet: text.slice(0, 600), internship: INTERN_WORDS.test(said.title) || undefined }];
}

export function parseBluesky(data: any): RawJob[] {
  return (data?.posts || []).flatMap((p: any) => {
    const links: string[] = [p.record?.embed?.external?.uri, ...(p.record?.facets || []).flatMap((f: any) => (f.features || []).map((x: any) => x.uri))].filter(Boolean);
    const text = String(p.record?.text || '');
    return postJob('Bluesky post', p.uri, text, links[0] || text.match(/https:\/\/\S+/)?.[0], `https://bsky.app/profile/${p.author?.handle}/post/${String(p.uri).split('/').pop()}`, Date.parse(p.record?.createdAt) || undefined);
  });
}

export function parseMastodon(data: any): RawJob[] {
  return (Array.isArray(data) ? data : []).flatMap((s: any) => {
    const html = String(s.content || '');
    const link = [...html.matchAll(/<a\s[^>]*>/g)].map(([a]) => (/mention|hashtag/.test(a) ? '' : a.match(/href="([^"]+)"/)?.[1] || '')).find((h) => h);
    return postJob('Mastodon post', String(s.uri || s.id), htmlToText(html), link && decodeEntities(link), s.url, Date.parse(s.created_at) || undefined);
  });
}

/** "Bild AI (YC W25) Is Hiring Founding Product Engineers", from Hacker News' own job posts. */
export function parseHnJobs(data: any): RawJob[] {
  return (data?.hits || []).flatMap((h: any) => {
    const m = String(h.title || '').match(/^(.+?)\s*\((YC [A-Z]\d+)\)\s+is hiring\s+(?:for\s+)?(?:an?\s+)?(.+?)(?:\s+(?:in|based in)\s+([^()]+)|\s*\(([^()]+)\))?$/i);
    if (!m || !/^https:/.test(h.url || '')) return [];
    const location = (m[4] || m[5] || '').trim();
    return [{ source: 'web' as const, sourceId: `hn:${h.objectID}`, sourceLabel: 'Hacker News', sourceUrl: `https://news.ycombinator.com/item?id=${h.objectID}`, title: m[3].trim(), company: m[1].trim(), location, remote: /remote/i.test(location), url: h.url, postedAt: h.created_at_i ? h.created_at_i * 1000 : undefined, tags: [], smallTeamReason: m[2] }];
  });
}

// ---------- articles ----------

/** Blogs that post openings for students and freshers in India. */
export const JOB_BLOGS = [
  { name: 'FoundTheJob', url: 'https://foundthejob.com/feed/' },
  { name: 'FreshersHunt', url: 'https://freshershunt.in/feed/' },
  { name: 'OffCampusJobs4u', url: 'https://offcampusjobs4u.com/feed/' },
  { name: 'FresherOpenings', url: 'https://fresheropenings.com/feed/' },
];
const NOT_AN_EMPLOYER = /addtoany|facebook|twitter|\bx\.com|instagram|youtube|youtu\.be|whatsapp|wa\.me|telegram|t\.me|linkedin|google|pinterest|wordpress|gravatar|amzn\.to|naukri|internshala|indeed/i;
const CAREERS = /(?:^|[./-])(?:careers?|jobs?|join|recruit\w*|hiring|talent|apply)(?:[./-]|$)|myworkdayjobs|greenhouse|lever\.co|ashbyhq|smartrecruiters|workable|icims|oraclecloud|taleo|successfactors|eightfold/i;

/** The employer's own page an article sends people to. Never a social, shortener or portal link. */
export function employerLink(html: string, articleUrl: string): string | undefined {
  const own = new URL(articleUrl).hostname.replace(/^www\./, '');
  for (const [, href] of html.matchAll(/href=["'](https:\/\/[^"']+)["']/gi)) {
    const url = decodeEntities(href);
    const host = url.split('/')[2]?.toLowerCase() || '';
    if (!host.endsWith(own) && !NOT_AN_EMPLOYER.test(host) && !SHORTENER.test(url) && CAREERS.test(url.slice(8))) return url;
  }
  return undefined;
}

/** "Thales Off Campus Drive 2026 Hiring Software Intern | Freshers Can Apply Now" → Thales, Software Intern. */
export function readHeadline(headline: string): { company: string; title: string } | null {
  const main = headline.split(/\s+[|–—]\s+/);
  const m = main[0].match(/^(.{2,40}?)\s+(?:is hiring|mega|off[- ]?campus|recruitment|careers?|hiring|internships?|walk[- ]?in|freshers?)\b/i);
  if (!m) return null;
  const rest = `${main[0].slice(m[1].length)} | ${main.slice(1).join(' | ')}`;
  const role = rest.match(/(?:[Hh]iring(?: [Ff]reshers)?(?: for| as)?|\bfor\b|\bas\b)\s+(?:the\s+|an?\s+)?((?![Ff]reshers\b)[A-Z][^|:]{3,70}?)(?=\s+(?:[Rr]oles?|[Pp]ositions?|[Pp]osts?)\b|\s*[|:(]|$)/)?.[1] || main.slice(1).find((p) => ROLE.test(p) && !/apply/i.test(p)) || (/internship/i.test(main[0]) ? 'Internship' : '');
  return role ? { company: m[1].trim(), title: role.replace(/\s*\(.*$/, '').trim() } : null;
}

const CITY = /\b(Bengaluru|Bangalore|Hyderabad|Pune|Chennai|Mumbai|Delhi|Gurgaon|Gurugram|Noida|Kolkata|Ahmedabad|Kochi|Jaipur)\b/;
async function fromBlog(blog: (typeof JOB_BLOGS)[number], p: MatchProfile, host: SearchHost): Promise<{ jobs: RawJob[]; text: string } | undefined> {
  const res = await host.fetchText(blog.url, { credentials: 'omit' });
  if (!res.ok) return undefined;
  const jobs: RawJob[] = [];
  let opened = 0;
  let text = '';
  for (const item of feedItems(res.text)) {
    const said = readHeadline(item.title);
    if (!said || !/^https:/.test(item.link)) continue;
    const body = htmlToText(item.html);
    const place = `${item.title} ${body}`.match(CITY)?.[1];
    const job: RawJob = { source: 'web', sourceId: item.link, sourceLabel: `${blog.name} article`, sourceUrl: item.link, ...said, location: place ? `${place}, India` : 'India', remote: /work from home|\bwfh\b|\bremote\b/i.test(`${item.title} ${body}`), url: item.link, postedAt: item.at, tags: [], snippet: body.slice(0, 600), internship: INTERN_WORDS.test(said.title) || undefined };
    if (!scoreJob(job, p)) continue; // only open articles about roles the user wants
    let html = item.html;
    let url = employerLink(html, item.link);
    if (!url && opened < 5) {
      opened++;
      const page = await host.fetchText(item.link, { credentials: 'omit' });
      html = page.ok ? page.text : '';
      url = employerLink(html, item.link);
    }
    text += html;
    // Without the employer's own page there is nothing to check the article against.
    if (url) jobs.push({ ...job, url });
  }
  return { jobs, text: text + res.text };
}

// ---------- the web at large ----------

/** Once a day, with the user's own free Groq key: which companies have such an opening on their own board? */
async function askTheWeb(p: MatchProfile): Promise<string> {
  const { groqApiKey } = await getSettings();
  const last = await db.sourceFetches.get('websearch');
  if (!groqApiKey || (last && Date.now() - last.fetchedAt < 24 * HOUR)) return '';
  await db.sourceFetches.put({ id: 'websearch', fetchedAt: Date.now(), count: 0 });
  const role = p.queries[0];
  const where = p.search.scope === 'remote' ? 'remote' : 'remote or in India';
  const text = await groqWebSearch(groqApiKey, `Search the web for companies that are hiring for "${role}" now (${where}). Search several times, for example: site:jobs.ashbyhq.com ${role} remote; site:jobs.lever.co ${role} India; site:job-boards.greenhouse.io ${role} remote; site:apply.workable.com ${role}; site:recruitee.com ${role}; site:teamtailor.com ${role}. Prefer small and lesser-known companies. List every job link you saw on those sites as a full URL, one per line, and nothing else.`).catch(() => '');
  await db.sourceFetches.put({ id: 'websearch', fetchedAt: Date.now(), count: boardLinks(text).length });
  return text;
}

/** Sites this source reads, for the count shown to the user. */
export const WEB_COUNT = 3 + JOB_BLOGS.length;

export async function searchWeb(p: MatchProfile, host: SearchHost): Promise<RawJob[]> {
  const json = async (url: string) => {
    const res = await host.fetchText(url, { credentials: 'omit' });
    try {
      return res.ok ? { text: res.text, data: JSON.parse(res.text) } : undefined;
    } catch {
      return undefined;
    }
  };
  const month = Math.floor(Date.now() / 1000) - 30 * 86_400;
  const bsky = (q: string) => `https://api.bsky.app/xrpc/app.bsky.feed.searchPosts?${new URLSearchParams({ q, sort: 'latest', limit: '100' })}`;
  const hn = (tags: string, query: string) => `https://hn.algolia.com/api/v1/search_by_date?${new URLSearchParams({ tags, query, hitsPerPage: '100', numericFilters: `created_at_i>${month}` })}`;
  const asks: { name: string; url: string; parse: (d: any) => RawJob[] }[] = [
    ...p.queries.slice(0, 3).map((q) => ({ name: 'Bluesky', url: bsky(`${q} hiring`), parse: parseBluesky })),
    ...['hiring', 'internship', 'fedihire'].map((t) => ({ name: 'Mastodon', url: `https://mastodon.social/api/v1/timelines/tag/${t}?limit=40`, parse: parseMastodon })),
    { name: 'Hacker News', url: hn('job', ''), parse: parseHnJobs },
    ...['ashbyhq.com', 'jobs.lever.co', 'greenhouse.io', 'intern remote hiring'].map((q) => ({ name: 'Hacker News', url: hn('comment', q), parse: () => [] })), // only for the links in them
  ];
  const [posts, blogs, found] = await Promise.all([
    Promise.all(asks.map(async (a) => ({ ...a, got: await json(a.url) }))),
    Promise.all(JOB_BLOGS.map(async (b) => ({ name: b.name, got: await fromBlog(b, p, host).catch(() => undefined) }))),
    askTheWeb(p),
  ]);
  if (posts.every((x) => !x.got) && blogs.every((x) => !x.got)) throw new SourceBlocked('Posts and articles couldn’t be read just now; Hirivo will try again later.');
  const learned = (
    await Promise.all([...posts, ...blogs].map((x) => learnBoards(boardLinks(x.got?.text || ''), x.name)).concat(learnBoards(boardLinks(found), 'Web search')))
  ).flat();
  const direct = await jobsAtNewCompanies(learned, host, p);
  return [...direct, ...posts.flatMap((x) => (x.got ? x.parse(x.got.data) : [])), ...blogs.flatMap((x) => x.got?.jobs || [])];
}
