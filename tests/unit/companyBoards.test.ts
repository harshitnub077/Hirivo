// The company boards Hirivo learns from links everywhere, the small remote-job feeds, and jobs
// named in posts and articles.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../../src/db';
import { patchSettings } from '../../src/db/settings';
import { boardLinks, jobsAtNewCompanies, learnBoards, learnFromJobs, parseBoardUrl, readBoard, searchCompanyBoards, SEED_BOARDS } from '../../src/services/companyBoards';
import { getMatchProfile } from '../../src/services/discover';
import { FEEDS, parseFeed, parseNomads } from '../../src/services/discover/sources/feeds';
import { employerLink, parseBluesky, parseHnJobs, parseMastodon, readHeadline, readPost, searchWeb } from '../../src/services/discover/sources/web';
import { parseInternData } from '../../src/services/discover/sources/world';
import type { RawJob, SearchHost } from '../../src/services/discover/types';

const now = Date.now();
const iso = (days: number) => new Date(now - days * 86_400_000).toISOString();
const hostOf = (answers: Record<string, unknown>) => {
  const asked: string[] = [];
  const host = {
    fetchText: vi.fn(async (url: string) => {
      asked.push(url);
      const hit = Object.entries(answers).find(([k]) => url.includes(k))?.[1];
      if (hit === undefined) return { ok: false, status: 404, url, text: '' };
      if (typeof hit === 'number') return { ok: false, status: hit, url, text: '' };
      return { ok: true, status: 200, url, text: typeof hit === 'string' ? hit : JSON.stringify(hit) };
    }),
  } as unknown as SearchHost;
  return { host, asked };
};
const ashby = (...jobs: object[]) => ({ jobs: jobs.map((j, i) => ({ id: `j${i}`, title: 'AI Intern', location: 'Remote', isRemote: true, jobUrl: `https://jobs.ashbyhq.com/x/j${i}`, publishedAt: iso(2), ...j })) });

beforeEach(async () => {
  await Promise.all([db.boards.clear(), db.sourceFetches.clear()]);
  await patchSettings({ groqApiKey: '', chosenRoles: ['AI Intern'], targetRoles: ['ai', 'machine learning'], search: { jobType: 'both', scope: 'india', city: '', radiusKm: 25, workModes: ['remote', 'hybrid', 'onsite'], experience: 'fresher', postedWithinDays: 30 } });
});
afterEach(() => vi.unstubAllGlobals());

describe('recognising a company’s board', () => {
  it.each([
    ['https://job-boards.greenhouse.io/acme/jobs/12?gh_src=x', 'greenhouse', 'acme'],
    ['https://boards.greenhouse.io/embed/job_app?for=acme&token=1', 'greenhouse', 'acme'],
    ['https://jobs.lever.co/acme/1-2/apply', 'lever', 'acme'],
    ['https://jobs.ashbyhq.com/Superhuman%20Platform%20Inc/1', 'ashby', 'Superhuman Platform Inc'],
    ['https://apply.workable.com/acme/j/ABC/', 'workable', 'acme'],
    ['https://jobs.smartrecruiters.com/Acme1/744-x', 'smartrecruiters', 'Acme1'],
    ['https://acme.recruitee.com/o/ai-intern', 'recruitee', 'acme'],
    ['https://acme.jobs.personio.com/job/1', 'personio', 'acme'],
    ['https://acme.teamtailor.com/jobs/1', 'teamtailor', 'acme'],
  ])('%s', (url, ats, slug) => expect(parseBoardUrl(url)).toEqual({ ats, slug }));
  it('ignores links that name no company', () => {
    for (const u of ['https://apply.workable.com/j/ABC', 'https://www.recruitee.com/pricing', 'https://jobs.lever.co/', 'https://acme.dev/careers', 'nonsense']) expect(parseBoardUrl(u)).toBeNull();
  });
  it('finds every board linked in a text, a page or JSON', () => {
    expect(boardLinks('see https://jobs.lever.co/acme/1. Also {"u":"https:\\/\\/jobs.ashbyhq.com\\/kettle\\/2"} and <a href="https:&#x2F;&#x2F;boards.greenhouse.io&#x2F;tin&#x2F;jobs&#x2F;3">x</a> https://jobs.lever.co/acme/9').map((b) => b.slug)).toEqual(['acme', 'kettle', 'tin']);
  });
});

describe('reading and remembering boards', () => {
  it('returns null for a board that isn’t there, and throws when it can’t tell', async () => {
    const { host } = hostOf({ busy: 503, page: '<html>Sign in</html>' });
    expect(await readBoard({ ats: 'lever', slug: 'gone' }, host)).toBeNull();
    expect(await readBoard({ ats: 'lever', slug: 'page' }, host)).toBeNull();
    await expect(readBoard({ ats: 'lever', slug: 'busy' }, host)).rejects.toThrow(/503/);
  });
  it('reads Personio and Teamtailor feeds', async () => {
    const { host } = hostOf({
      'acme.jobs.personio.de': `<workzag-jobs><position><id>7</id><office>Remote</office><name>AI Working Student &amp; Intern</name><createdAt>${iso(1)}</createdAt><applyUrl>https://acme.jobs.personio.de/job/7</applyUrl></position></workzag-jobs>`,
      'kettle.teamtailor.com': `<rss><item><title>ML Intern</title><description>&lt;p&gt;Models&lt;/p&gt;</description><pubDate>${new Date(now).toUTCString()}</pubDate><link>https://kettle.teamtailor.com/jobs/1</link><remoteStatus>fully</remoteStatus><guid>g1</guid><tt:locations><tt:location><tt:city>Oslo</tt:city><tt:country>Norway</tt:country></tt:location></tt:locations></item></rss>`,
    });
    expect((await readBoard({ ats: 'personio', slug: 'acme' }, host))![0]).toMatchObject({ title: 'AI Working Student & Intern', location: 'Remote', remote: true, url: 'https://acme.jobs.personio.de/job/7' });
    expect((await readBoard({ ats: 'teamtailor', slug: 'kettle' }, host, 'Kettle'))![0]).toMatchObject({ company: 'Kettle', location: 'Oslo, Norway', remote: true, snippet: 'Models' });
  });
  it('learns companies open to India from the jobs a site returns, once each', async () => {
    const job = (url: string, location: string) => ({ source: 'startups', sourceLabel: 'Accel startups', sourceId: url, title: 'AI', company: 'Acme', location, remote: true, url, tags: [] }) as RawJob;
    await learnFromJobs([job('https://jobs.lever.co/acme/1', 'Bengaluru'), job('https://jobs.lever.co/acme/2', 'Remote'), job('https://jobs.lever.co/usonly/1', 'United States')]);
    expect(await db.boards.toArray()).toMatchObject([{ id: 'lever:acme', name: 'Acme', seenIn: 'Accel startups' }]);
    expect(await learnBoards([{ ats: 'lever', slug: 'ACME' }], 'again')).toEqual([]);
  });
  it('asks each board once a day, keeps roles open to India, and lets a dead board rest', async () => {
    const { host, asked } = hostOf({ 'job-board/kettle': ashby({}, { title: 'AI Engineer', location: 'New York', isRemote: false }, { title: 'Chef' }) });
    await learnBoards([{ ats: 'ashby', slug: 'kettle', name: 'Kettle' }], 'test');
    const p = await getMatchProfile();
    const jobs = await searchCompanyBoards(p, host);
    expect(jobs.map((j) => [j.title, j.company])).toEqual([['AI Intern', 'Kettle']]);
    expect(asked.length).toBe(SEED_BOARDS.length + 1);
    expect(await db.boards.get('ashby:kettle')).toMatchObject({ hits: 1, misses: 0 });
    asked.length = 0;
    expect(await searchCompanyBoards(p, host)).toHaveLength(1); // still returned, without asking again
    expect(asked).toEqual([]);
  });
});

describe('the feeds', () => {
  const read = (name: string, item: string) => parseFeed(FEEDS.find((f) => f.name === name)!, `<rss><item>${item}</item></rss>`)[0];
  it('reads each site’s own way of naming the role, company and place', () => {
    expect(read('We Work Remotely', '<title>Acme, Inc.: AI Intern</title><region>Anywhere in the World</region><link>https://weworkremotely.com/x?utm_source=rss&amp;utm_medium=feed</link>')).toMatchObject({ title: 'AI Intern', company: 'Acme, Inc.', location: 'Anywhere in the World', url: 'https://weworkremotely.com/x' });
    expect(read('NoDesk', '<title>AI Intern (Remote) at Kettle</title><link>https://nodesk.co/1</link>')).toMatchObject({ title: 'AI Intern', company: 'Kettle', internship: true });
    expect(read('Jobspresso', '<title>AI Engineer</title><dc:creator><![CDATA[Rightway<br>⚲&nbsp;United States]]></dc:creator><link>https://jobspresso.co/1</link>')).toMatchObject({ company: 'Rightway', location: 'United States' });
    expect(parseNomads(JSON.stringify([{ url: 'https://w.com/1', title: 'AI Intern', company_name: 'Tin', location: 'APAC', pub_date: iso(1), tags: 'python,ai' }]))[0]).toMatchObject({ company: 'Tin', location: 'APAC', tags: ['python', 'ai'] });
  });
  it('reads the students’ internship data, open ones only', () => {
    const row = { active: true, is_visible: true, url: 'https://x.dev', title: 'AI Intern', company_name: 'Acme', locations: ['Remote in India'], date_posted: 1796226642, id: 'a' };
    expect(parseInternData(JSON.stringify([row, { ...row, active: false }]))).toMatchObject([{ company: 'Acme', remote: true, postedAt: 1796226642000 }]);
  });
});

describe('jobs named in posts', () => {
  it.each([
    ['🆕 AI Engineer Intern at Samsung Electronics · Paris\n\nhttps://x.dev #AIJobs', 'AI Engineer Intern', 'Samsung Electronics', 'Paris'],
    ['New role: Software Engineer, AI Intern @ Rescale in Remote - United States. Apply → https://x.dev', 'Software Engineer, AI Intern', 'Rescale', 'Remote, United States'],
    ['CLEAR is hiring Director of Engineering, Members\n🌎 New York City, New York', 'Director of Engineering, Members', 'CLEAR', 'New York City, New York'],
    ['⭐ Rescale has a Intern - Software Engineer, Agent Platform internship open, remote in United States', 'Intern - Software Engineer, Agent Platform', 'Rescale', 'Remote, United States'],
  ])('%s', (text, title, company, location) => expect(readPost(text)).toEqual({ title, company, location }));
  it('ignores posts that don’t name a role and a company', () => {
    for (const t of ['We are hiring engineers, DM me!', 'I love working at Google', 'Jobs in Hyderabad: the biggest hirers', 'Looking for an AI internship, please help']) expect(readPost(t)).toBeNull();
  });
  it('takes the link from the post itself, never a shortened or chat link', () => {
    const post = (uri: string) => ({ posts: [{ uri: 'at://did/app.bsky.feed.post/abc', author: { handle: 'jobs.example' }, record: { text: 'AI Intern at Kettle · Remote\nkettle.dev/j…', createdAt: iso(1), facets: [{ features: [{ uri }] }] } }] });
    expect(parseBluesky(post('https://kettle.dev/jobs/1'))).toMatchObject([{ url: 'https://kettle.dev/jobs/1', sourceUrl: 'https://bsky.app/profile/jobs.example/post/abc' }]);
    expect(parseBluesky(post('https://bit.ly/x'))).toEqual([]);
    expect(parseBluesky(post('https://chat.whatsapp.com/x'))).toEqual([]);
    expect(parseMastodon([{ id: '1', url: 'https://m.s/1', created_at: iso(1), content: '<p>ML Intern at Tin · Pune</p><a class="mention hashtag" href="https://m.s/tags/x">#x</a> <a href="https://tin.dev/1">tin</a>' }])).toMatchObject([{ company: 'Tin', url: 'https://tin.dev/1' }]);
  });
  it('reads Hacker News’ job posts', () => {
    expect(parseHnJobs({ hits: [{ objectID: '1', title: 'Bild AI (YC W25) Is Hiring an ML Engineer in San Francisco', url: 'https://jobs.ashbyhq.com/bild-ai/1', created_at_i: 1 }, { objectID: '2', title: 'CollectWise (YC F24) Is Hiring', url: 'https://x.dev' }] })).toMatchObject([{ title: 'ML Engineer', company: 'Bild AI', location: 'San Francisco' }]);
  });
});

describe('articles', () => {
  it('reads the company and role from a headline', () => {
    expect(readHeadline('Thales Off Campus Drive 2026 Hiring Software Intern | Freshers Can Apply Now')).toEqual({ company: 'Thales', title: 'Software Intern' });
    expect(readHeadline('Amazon Hiring 2026 for Digital Content Associate Role | Apply Online')).toEqual({ company: 'Amazon', title: 'Digital Content Associate' });
    expect(readHeadline('PwC Off Campus Drive 2026 | Hiring Freshers as Associate Data Science | Apply Now')).toEqual({ company: 'PwC', title: 'Associate Data Science' });
    expect(readHeadline('UPSC CMS Syllabus 2027 & Exam Pattern')).toBeNull();
  });
  it('sends people to the employer’s own page only', () => {
    const html = '<a href="https://foundthejob.com/careers">more</a><a href="https://www.linkedin.com/jobs/1">x</a><a href="https://bit.ly/jobs">y</a><a href="https://careers.thalesgroup.com/job/1?a=1&amp;b=2">Apply</a>';
    expect(employerLink(html, 'https://foundthejob.com/a')).toBe('https://careers.thalesgroup.com/job/1?a=1&b=2');
    expect(employerLink('<a href="https://t.me/jobs">Join</a>', 'https://foundthejob.com/a')).toBeUndefined();
  });
  it('drops an article that never links to the employer, and reads a newly found company at once', async () => {
    const item = (t: string, body: string) => `<item><title>${t}</title><link>https://foundthejob.com/${encodeURIComponent(t)}</link><pubDate>${new Date(now).toUTCString()}</pubDate><content:encoded><![CDATA[${body}]]></content:encoded></item>`;
    const { host } = hostOf({
      'foundthejob.com/feed': `<rss>${item('Acme Hiring AI Intern | Apply', '<a href="https://careers.acme.com/1">Apply</a> Pune')}${item('Fake Hiring AI Intern | Apply', '<a href="https://t.me/x">Join</a>')}</rss>`,
      'tags=comment': { hits: [{ comment_text: 'We are at https:&#x2F;&#x2F;jobs.ashbyhq.com&#x2F;kettle&#x2F;1' }] },
      'job-board/kettle': ashby({}),
    });
    const jobs = await searchWeb(await getMatchProfile(), host);
    expect(jobs.map((j) => [j.company, j.source, j.location])).toEqual([['Kettle', 'boards', 'Remote'], ['Acme', 'web', 'Pune, India']]);
    expect(await jobsAtNewCompanies([], host, await getMatchProfile())).toEqual([]);
  });
});
