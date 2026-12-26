// @vitest-environment jsdom
// India and abroad, lesser-known sites, Internshala's company check and hiring posts with links.
// Pages mirror the real ones; every person and company is made up.
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/services/discover/sources/common', async (orig) => ({ ...((await orig()) as object), sleep: vi.fn(async () => undefined) }));

import { db, type DiscoveredJob } from '../../src/db';
import { patchSettings } from '../../src/db/settings';
import { pickAutoMatches } from '../../src/services/autopilot/auto';
import { runDiscover } from '../../src/services/discover';
import { judgeRecord, parseInternshalaRecord } from '../../src/services/discover/internshalaCheck';
import { scoreJob } from '../../src/services/discover/rank';
import { quietReason, regionOf } from '../../src/services/discover/region';
import { screenMatches } from '../../src/services/discover/screen';
import { parseInternList, parseRemoteJobs, parseSmartRecruiters, parseStartupBoard, parseTheHub, parseWorkable, STARTUP_BOARDS, startupBoardUrls } from '../../src/services/discover/sources/world';
import { findHiringPosts, isPostsWebSearch, parsePublicPost, postLinks, postsWebSearchUrl, savePosts, toPostRow } from '../../src/services/hiringPosts';

const NOW = Date.now();
const search = { jobType: 'internship' as const, workModes: ['remote' as const], scope: 'india' as const, experience: 'fresher' as const, city: '', radiusKm: 25 as const, postedWithinDays: 7 as const };
const profile = (over = {}) => ({ targets: ['ai'], queries: ['AI intern'], skills: [], locationPreference: 'india' as const, smallTeamsOnly: false, search: { ...search, ...over } });
const row = (over: Partial<DiscoveredJob> = {}): DiscoveredJob => ({ id: 'internshala:1', source: 'internshala', sourceLabel: 'Internshala', kind: 'job', title: 'AI Intern', company: 'Acme', location: 'Work from home', remote: true, url: 'https://internshala.com/internship/detail/1', tags: [], score: 80, matchReasons: [], status: 'new', firstSeenAt: 1, ...over });
beforeEach(async () => void (await Promise.all(db.tables.map((t) => t.clear()))));

describe('India or abroad', () => {
  const at = (location: string, remote = true, source = 'workable') => regionOf({ location, remote, source } as never, 'india');
  it('reads who can take a job from its own words', () => {
    expect(at('Bengaluru, India')).toEqual({ region: 'india', openTo: 'india' });
    expect(at('Worldwide')).toEqual({ region: 'abroad', openTo: 'anywhere' });
    expect(at('Remote')).toEqual({ region: 'abroad', openTo: 'unclear' });
    expect(at('Remote - Warsaw, Poland').openTo).toBe('limited');
    expect(at('Indianapolis, IN').region).toBe('abroad'); // not India
    expect(at('Anantapur', true, 'linkedin').region).toBe('india'); // LinkedIn was asked for India
  });
  it('keeps limited jobs out of the top and out of Automation, and drops abroad when asked', () => {
    const job = { source: 'workable' as const, sourceId: '1', sourceLabel: '', title: 'AI Intern', company: 'X', location: 'Remote', remote: true, url: 'u', tags: [] };
    const open = scoreJob(job, profile())!.score;
    expect(scoreJob({ ...job, location: 'Spain' }, profile())!.score).toBeLessThan(open);
    expect(scoreJob(job, profile({ noAbroad: true }))).toBeNull();
    const ap = { autopilot: { enabled: true, autoApply: true, dailyLimit: 9 } as never };
    const w = { source: 'workable' as const, url: 'https://jobs.workable.com/1' };
    expect(pickAutoMatches([row({ ...w, openTo: 'limited' })], [], ap)).toEqual([]);
    expect(pickAutoMatches([row({ ...w, openTo: 'anywhere' })], [], ap)).toHaveLength(1);
  });
  it('calls competition low only from numbers', () => {
    expect(quietReason({ applicants: 12 })).toBe('12 applicants so far');
    expect(quietReason({ posting: { readAt: 1, description: '', applicants: 'Be among the first 25 applicants' } })).toBe('Fewer than 25 applicants');
    expect(quietReason({ posting: { readAt: 1, description: '', applicants: 'Over 200 applicants' } })).toBeUndefined();
    expect(quietReason({ teamSize: 10, companySize: '1 to 10 people' })).toBe('Team of 1 to 10 people');
    expect(quietReason({})).toBeUndefined();
  });
});

describe('lesser-known sites', () => {
  it('reads an investor’s startup board, with company size and stage', () => {
    const jobs = { found: [{ id: 5, title: 'AI Intern', url: 'https://jobs.ashbyhq.com/x/5', workMode: 'remote', locations: [], searchableLocations: ['Remote'], createdAt: 1798000000, seniority: 'internship', organization: { name: 'Tiny', headCount: 1, stage: 'pre_seed' } }] };
    const html = `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: { initialState: { jobs } } } })}</script>`;
    expect(parseStartupBoard(html, 'Antler')[0]).toMatchObject({ company: 'Tiny', location: 'Remote', smallTeamReason: 'Pre-seed · 1 to 10 people', sourceLabel: 'Antler startups', postedAt: 1798000000000, internship: true });
    expect(parseStartupBoard('<html>down</html>', 'Antler')).toEqual([]);
    const urls = startupBoardUrls(profile() as never);
    expect(urls).toHaveLength(STARTUP_BOARDS.length); // remote only: one page each
    expect(JSON.parse(atob(new URL(urls[0].url).searchParams.get('filter')!))).toEqual({ seniority: ['internship'], work_mode: ['remote'] });
  });
  it('reads Workable, SmartRecruiters, RemoteJobs.org, the student lists and The Hub', () => {
    expect(parseWorkable({ jobs: [{ id: 'a', title: 'AI Intern', company: { title: 'W' }, locations: ['TELECOMMUTE', 'Egypt'], location: { countryName: 'Egypt' }, workplace: 'remote', url: 'u', created: '2026-12-15T06:10:23.172Z' }] })[0]).toMatchObject({ location: 'Egypt', remote: true, internship: true });
    expect(parseSmartRecruiters({ content: [{ id: 1, name: 'AI Internship', company: { name: 'S' }, location: { city: 'Pune', country: 'in' }, applyUrl: 'u' }] })[0]).toMatchObject({ location: 'Pune, India', internship: true });
    const rj = (allowed: string[]) => parseRemoteJobs({ data: [{ id: 1, title: 'AI Intern', company: { name: 'R' }, location: 'Europe', location_normalization: { allowed_countries: allowed }, url: 'u' }] })[0].location;
    expect(rj(['US', 'IN'])).toBe('India');
    expect(rj(['DE', 'FR', 'ES', 'IT'])).toBe('Germany, France, Spain and 1 more countries');
    const md = '| Company | Position | Location | Posting | Age |\n| <a href="https://x.example"><strong>Listly</strong></a> | AI Intern | Remote | <a href="https://x.example/jobs/1?a=1&amp;b=2"><img src="i.png" alt="Apply" width="70"/></a> | 3d |';
    expect(parseInternList(md, NOW)[0]).toMatchObject({ company: 'Listly', title: 'AI Intern', url: 'https://x.example/jobs/1?a=1&b=2', postedAt: NOW - 3 * 86_400_000 });
    expect(parseTheHub('<div class="card-job-find-list"><span class="card-job-find-list__position">AI Engineering Intern</span><div class="bullet-inline-list"><span>Nord</span> <span>Oslo</span> <span>Internship</span></div><a href="/jobs/6aa667bf"></a></div>')[0]).toMatchObject({ company: 'Nord', location: 'Oslo', url: 'https://thehub.io/jobs/6aa667bf' });
  });
  it('believes the copy that says which countries, whichever site answers first', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 500 })));
    await patchSettings({ chosenRoles: ['AI Intern'], targetRoles: ['ai'], search });
    const list = '| <a href="https://x.example"><strong>CareTest</strong></a> | AI Intern | Remote | <a href="https://x.example/1"><img src="i.png"/></a> | 3d |';
    const api = JSON.stringify({ data: [{ id: 1, title: 'AI Intern', company: { name: 'CareTest' }, location: 'US', location_normalization: { allowed_countries: ['US'] }, url: 'https://remotejobs.org/1', posted_at: new Date(NOW).toISOString() }] });
    for (const slow of ['githubusercontent', 'remotejobs']) {
      await Promise.all(db.tables.filter((t) => t.name !== 'settings').map((t) => t.clear()));
      const host = { fetchText: async (url: string) => (url.includes(slow) && (await new Promise((r) => setTimeout(r, 30))), { ok: true, status: 200, url, text: url.includes('AI-College') ? list : url.includes('remotejobs') ? api : '' }), scrapeTab: async () => ({ host: '', jobs: [] }) };
      await runDiscover({ host });
      const jobs = await db.discovered.toArray();
      expect(jobs).toHaveLength(1);
      expect(jobs[0]).toMatchObject({ openTo: 'limited', location: 'United States' });
    }
  });
  it('asks the slow-changing sites only a few times a day, whoever presses Search', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 500 })));
    await patchSettings({ chosenRoles: ['AI Intern'], targetRoles: ['ai'], search });
    const asked: string[] = [];
    const host = { fetchText: async (url: string) => (asked.push(url), { ok: true, status: 200, url, text: '{}' }), scrapeTab: async () => ({ host: '', jobs: [] }) };
    await runDiscover({ host, force: true });
    const boards = () => asked.filter((u) => u.includes('jobs.accel.com')).length;
    expect(boards()).toBe(1);
    await runDiscover({ host, force: true });
    expect(boards()).toBe(1);
  });
});

describe('Internshala companies', () => {
  const page = (activity: string) => `<body><div>18 applicants</div><div class="internship_details">Build AI features with our team.</div><div class="activity_section">${activity}</div></body>`;
  const judge = (activity: string) => judgeRecord(parseInternshalaRecord(page(activity))!);
  it('hides impossible hiring records and keeps ordinary ones', () => {
    expect(judge('Hiring since April 2026 493 opportunities posted 26218 candidates hired').tone).toBe('risk');
    expect(judge('Hiring since April 2026 181 opportunities posted').tone).toBe('risk');
    expect(judge('Hiring since May 2025 1 opportunity posted').tone).toBe('caution');
    expect(judge('Hiring since October 2020 109 opportunities posted 55 candidates hired')).toEqual({ note: 'On Internshala since October 2020: 109 listings, 55 hired.' });
    expect(parseInternshalaRecord('<body>Please log in</body>')).toBeNull();
  });
  it('checks each company once, and Automation waits for the check', async () => {
    const ap = { autopilot: { enabled: true, autoApply: true, dailyLimit: 9 } as never };
    expect(pickAutoMatches([row()], [], ap)).toEqual([]);
    const fetcher = vi.fn(async () => new Response(page('Hiring since May 2023 6 opportunities posted 4 candidates hired')));
    vi.stubGlobal('fetch', fetcher);
    await db.discovered.bulkPut([row({ screenedAt: 1 }), row({ id: 'internshala:2', url: 'https://internshala.com/internship/detail/2', title: 'ML Intern' })]);
    await screenMatches({ pauseMs: 0 });
    expect(fetcher).toHaveBeenCalledTimes(1);
    const rows = await db.discovered.toArray();
    expect(rows.every((r) => r.record && r.scamLevel === 'clear')).toBe(true);
    expect(pickAutoMatches(rows, [], ap)).toHaveLength(2);
  });
});

describe('hiring posts', () => {
  const A = 'https://www.linkedin.com/posts/meera-test_hiring-activity-7540095095241408513-qgdy';
  const B = 'https://www.linkedin.com/posts/ravi-test_ai-activity-7541788251993554944--HcE';
  const html = (text: string, author: object = { '@type': 'Person', name: 'Meera Test', url: 'https://in.linkedin.com/in/meera-test' }, at = NOW) => `<script type="application/ld+json">${JSON.stringify({ '@type': 'SocialMediaPosting', datePublished: new Date(at).toISOString(), articleBody: text, author })}</script>`;
  const read = (...a: Parameters<typeof html>) => toPostRow(parsePublicPost(html(...a), A)!, profile() as never, NOW);

  it('finds each link once in a results page or an AI answer', () => {
    expect(postLinks(`<a href="${A}">x</a><a href="${A}#:~:text=AI%20intern">y</a> \\"https:\\/\\/in.linkedin.com\\/posts\\/ravi-test_ai-activity-7541788251993554944--HcE\\" https://www.linkedin.com/posts/ https://www.linkedin.com/in/someone`)).toEqual([A, B]);
    expect(isPostsWebSearch(postsWebSearchUrl('AI Intern', false))).toBe(true);
    expect(isPostsWebSearch('https://www.google.com/search?q=cats')).toBe(false);
  });
  it('knows who is hiring from who is passing it on', () => {
    expect(read("We're hiring an AI Intern at Acme Labs. Remote in India. DM me.")).toMatchObject({ company: 'Acme Labs', title: 'AI Intern', region: 'india', posting: { poster: { name: 'Meera Test' } } });
    expect(read("We're hiring an AI Intern at Acme Labs. Remote in India. DM me.")!.posting!.shared).toBeUndefined();
    const page = { '@type': 'Organization', name: 'Job Alerts Daily', url: 'https://in.linkedin.com/company/job-alerts' };
    expect(read('PATH Labs is actively hiring an AI Intern, remote in India.', page)).toMatchObject({ company: 'PATH Labs', posting: { shared: true } });
    expect(read('𝐂𝐨𝐦𝐩𝐚𝐧𝐲: Orchid AI\nHiring: AI Intern, remote', page)).toMatchObject({ company: 'Orchid AI', posting: { shared: true } });
  });
  it('drops people looking for work, other roles and old posts', () => {
    expect(read("I'm looking for an AI internship. Is anyone hiring an AI intern?")).toBeNull();
    expect(read("We're hiring a Sales Intern at Acme.")).toBeNull();
    expect(read("We're hiring an AI Intern at Acme.", undefined, NOW - 60 * 86_400_000)).toBeNull();
  });
  it('opens every link signed out and keeps only posts that exist', async () => {
    await patchSettings({ chosenRoles: ['AI Intern'], targetRoles: ['ai'], search });
    const fetcher = vi.fn(async (u: string, init?: RequestInit) => (expect(init?.credentials).toBe('omit'), u === A ? new Response(html("We're hiring an AI Intern at Acme Labs. Remote.")) : new Response('', { status: 404 })));
    vi.stubGlobal('fetch', fetcher);
    expect(await savePosts([A, B])).toEqual({ saved: 1, read: 2, blocked: false });
    expect((await db.discovered.toArray()).map((j) => j.url)).toEqual([A]);
    expect(await savePosts([A])).toMatchObject({ read: 0 });
  });
  it('searches the web with the user’s Groq key, twice a day at most, and says when it fails', async () => {
    await patchSettings({ chosenRoles: ['AI Intern'], targetRoles: ['ai'], search, groqApiKey: '' });
    const fetcher = vi.fn(async (u: string) => (u.includes('groq') ? new Response(JSON.stringify({ choices: [{ message: { content: `1. ${A}\n2. ${B}` } }] })) : u === A ? new Response(html("We're hiring an AI Intern at Acme Labs. Remote.")) : new Response('', { status: 404 })));
    vi.stubGlobal('fetch', fetcher);
    expect(await findHiringPosts({ pauseMs: 0 })).toBe(0);
    expect(fetcher).not.toHaveBeenCalled(); // no key, no search
    await patchSettings({ groqApiKey: 'test-key' });
    expect(await findHiringPosts({ pauseMs: 0 })).toBe(1);
    const calls = fetcher.mock.calls.length;
    await findHiringPosts({ pauseMs: 0 });
    expect(fetcher).toHaveBeenCalledTimes(calls);
    vi.stubGlobal('fetch', async () => new Response('{"error":{"message":"tool not available"}}', { status: 400 }));
    await findHiringPosts({ now: NOW + 13 * 3_600_000, pauseMs: 0 });
    expect((await db.sourceFetches.get('posts'))?.error).toMatch(/tool not available/);
  });
});
