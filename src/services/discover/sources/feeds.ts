// Smaller remote-job sites that publish a feed. Each was read live on 2026-12-27.
import type { RawJob, SearchHost } from '../types';
import { SourceBlocked } from '../types';
import { decodeEntities, htmlToText } from '../hn';
import { boardLinks, learnBoards } from '../../companyBoards';
import { INTERN_WORDS } from './common';

export interface FeedItem {
  title: string;
  link: string;
  html: string;
  at?: number;
  field: (tag: string) => string;
}

/** The items of an RSS feed. Read with patterns: several of these feeds aren't valid XML. */
export function feedItems(xml: string): FeedItem[] {
  return (xml.match(/<item[\s>][\s\S]*?<\/item>/g) || []).map((item) => {
    const field = (tag: string) => {
      const raw = item.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`))?.[1] || '';
      const cdata = raw.match(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/)?.[1];
      return (cdata ?? decodeEntities(raw)).trim();
    };
    return { title: htmlToText(field('title')), link: field('link').replace(/[?&]utm_[^#]*$/, ''), html: field('content:encoded') || field('description'), at: Date.parse(field('pubDate')) || undefined, field };
  });
}

const titleAtCompany = (t: string): [string, string] | undefined => {
  const m = t.match(/^(.+) at (.+?)$/i);
  return m ? [m[1].trim(), m[2].trim()] : undefined;
};

interface Feed {
  name: string;
  site: string;
  url: string;
  /** [title, company, place]. The place is what the feed says; "Remote" when it says nothing. */
  read: (i: FeedItem) => [string, string, string] | undefined;
}

const plain = (i: FeedItem, place: string): [string, string, string] | undefined => {
  const t = titleAtCompany(i.title);
  return t && [t[0].replace(/\s*\(remote\)\s*$/i, ''), t[1], place];
};

export const FEEDS: Feed[] = [
  {
    name: 'We Work Remotely',
    site: 'weworkremotely.com',
    url: 'https://weworkremotely.com/remote-jobs.rss',
    read: (i) => {
      const m = i.title.match(/^(.+?):\s+(.+)$/);
      return m ? [m[2], m[1], i.field('region') || i.field('country') || 'Remote'] : undefined;
    },
  },
  { name: 'Real Work From Anywhere', site: 'www.realworkfromanywhere.com', url: 'https://www.realworkfromanywhere.com/rss.xml', read: (i) => plain(i, 'Worldwide') }, // the site only lists jobs open to every country
  { name: 'NoDesk', site: 'nodesk.co', url: 'https://nodesk.co/remote-jobs/index.xml', read: (i) => plain(i, 'Remote') },
  { name: 'Remote First Jobs', site: 'remotefirstjobs.com', url: 'https://remotefirstjobs.com/rss/jobs.rss', read: (i) => plain(i, 'Remote') },
  {
    name: 'Jobspresso',
    site: 'jobspresso.co',
    url: 'https://jobspresso.co/feed/?post_type=job_listing',
    read: (i) => {
      const [company, place] = htmlToText(i.field('dc:creator')).split(/\s*[⚲\n]\s*/).filter(Boolean);
      return company ? [i.title, company, place?.trim() || 'Remote'] : undefined;
    },
  },
  { name: 'Crypto Jobs List', site: 'api.cryptojobslist.com', url: 'https://api.cryptojobslist.com/jobs.rss', read: (i) => (i.field('dc:creator') ? [i.title, i.field('dc:creator'), i.field('media:location') || 'Remote'] : undefined) },
];
const NOMADS = { name: 'Working Nomads', url: 'https://www.workingnomads.com/api/exposed_jobs/' };
export const FEED_COUNT = FEEDS.length + 1;

export function parseFeed(feed: Feed, xml: string): RawJob[] {
  return feedItems(xml).flatMap((i) => {
    const [title, company, location] = feed.read(i) || [];
    if (!title || !company || !/^https:/.test(i.link)) return [];
    return [{ source: 'feeds' as const, sourceId: i.link, sourceLabel: feed.name, title, company, location: location!, remote: true, url: i.link, postedAt: i.at, tags: [], snippet: htmlToText(i.html).slice(0, 600), internship: INTERN_WORDS.test(title) || undefined }];
  });
}

export function parseNomads(text: string): RawJob[] {
  return (JSON.parse(text) as any[]).map((j) => ({
    source: 'feeds' as const,
    sourceId: j.url,
    sourceLabel: NOMADS.name,
    title: j.title,
    company: j.company_name,
    location: j.location || 'Remote',
    remote: true,
    url: j.url,
    postedAt: Date.parse(j.pub_date) || undefined,
    tags: String(j.tags || '').split(',').filter(Boolean),
    snippet: htmlToText(j.description || '').slice(0, 600),
    internship: INTERN_WORDS.test(j.title) || undefined,
  }));
}

export async function searchFeeds(host: SearchHost): Promise<RawJob[]> {
  const all = [...FEEDS.map((f) => ({ name: f.name, url: f.url, parse: (t: string) => parseFeed(f, t) })), { ...NOMADS, parse: parseNomads }];
  const answers = await Promise.all(
    all.map(async ({ name, url, parse }) => {
      const res = await host.fetchText(url, { credentials: 'omit' });
      if (!res.ok) return undefined;
      await learnBoards(boardLinks(res.text), name);
      try {
        return parse(res.text);
      } catch {
        return undefined; // not the feed it used to be
      }
    })
  );
  if (answers.every((a) => !a)) throw new SourceBlocked('None of the remote-job feeds answered; Hirivo will try again later.');
  return answers.flatMap((a) => a || []);
}
