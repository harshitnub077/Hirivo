// @vitest-environment jsdom
// What a LinkedIn match shows about the hiring person and the company, from signed-out pages.
// The markup mirrors LinkedIn's; every name and company is made up.
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/services/discover/sources/common', async (orig) => ({ ...((await orig()) as object), sleep: vi.fn(async () => undefined) }));

import { db, type DiscoveredJob } from '../../src/db';
import { patchSettings } from '../../src/db/settings';
import { pickAutoMatches } from '../../src/services/autopilot/auto';
import { runDiscover } from '../../src/services/discover';
import { screenMatches } from '../../src/services/discover/screen';
import { parseLinkedInPosting, searchLinkedIn } from '../../src/services/discover/sources/linkedin';
import { companyPage, companyPageUrl, parseCompanyPage, readTopCompanies, relevantPosts } from '../../src/services/linkedinCompany';

const JOB = `<h2 class="top-card-layout__title">AI Intern</h2>
<a class="topcard__org-name-link" href="https://in.linkedin.com/company/Acme-Labs?trk=x">Acme Labs</a><span class="topcard__flavor--bullet">India</span>
<figcaption class="num-applicants__caption"> 134 applicants </figcaption><code id="applyUrl"><!--"https://www.linkedin.com/redir?url=https%3A%2F%2Fjobs.lever.co%2Facme%2F1&amp;x=1"--></code>
<div class="message-the-recruiter"><p>Direct message the job poster</p><a class="base-card__full-link" href="https://in.linkedin.com/in/meera-test?trk=y">Meera Test</a><h3 class="base-main-card__title"> Meera Test </h3><h4 class="base-main-card__subtitle">Talent Lead</h4></div>
<div class="show-more-less-html__markup">Work on language models with our research team.</div>
<ul><li class="description__job-criteria-item"><h3>Industries</h3><span>Software Development</span></li></ul>`;
const post = (id: number, text: string, date: string) => ({ '@type': 'SocialMediaPosting', mainEntityOfPage: `https://www.linkedin.com/posts/acme_activity-${id}`, text, datePublished: date });
const COMPANY = (posts = [post(1, "We're hiring an AI Intern in Pune! Apply today.", '2026-12-23T00:00:00Z'), post(2, 'Recruiters and hiring teams open your GitHub first. Three tips.', '2026-12-24T00:00:00Z'), post(3, 'We are hiring a Sales Manager.', '2026-12-22T00:00:00Z'), post(4, "We're hiring an AI Intern.", '2025-01-01T00:00:00Z')]) => `
<script type="application/ld+json">${JSON.stringify({ '@graph': [...posts, { '@type': 'Organization', name: 'Acme Labs', description: 'We build things.' }] })}</script>
<div data-test-id="about-us__website"><dt>Website</dt><dd><a href="https://www.linkedin.com/redir/redirect?url=https%3A%2F%2Facme.example&amp;urlhash=1">acme.example</a></dd></div>
<div data-test-id="about-us__size"><dt>Company size</dt><dd> 2-10 employees </dd></div><div data-test-id="about-us__headquarters"><dt>Headquarters</dt><dd>Pune</dd></div>
<a data-tracking-control-name="org-employees" href="https://in.linkedin.com/in/ravi-test?trk=org-employees"><h3 class="base-main-card__title">Ravi Test</h3></a>
<a data-tracking-control-name="post-liker" href="https://in.linkedin.com/in/liker-test"><h3 class="base-main-card__title">Liker Test</h3></a>`;
const NOW = Date.parse('2026-12-26T00:00:00Z');
const row = (id: string, over: Partial<DiscoveredJob> = {}): DiscoveredJob => ({ id: `linkedin:${id}`, source: 'linkedin', sourceLabel: 'LinkedIn', kind: 'job', title: 'AI Intern', company: `Co ${id}`, location: 'India', remote: true, url: `https://www.linkedin.com/jobs/view/${id}/`, tags: [], score: 80, matchReasons: [], status: 'new', firstSeenAt: 1, ...over });

beforeEach(async () => void (await Promise.all(db.tables.map((t) => t.clear()))));

describe('the job page', () => {
  it('gives the person who posted it, the company page and the company’s own form', () => {
    expect(parseLinkedInPosting(JOB)).toMatchObject({
      poster: { name: 'Meera Test', role: 'Talent Lead', profileUrl: expect.stringMatching(/linkedin\.com\/in\/meera-test\/?$/) },
      companyUrl: 'https://www.linkedin.com/company/acme-labs/', applyUrl: 'https://jobs.lever.co/acme/1', applicants: '134 applicants', industry: 'Software Development',
    });
  });
  it('names nobody when LinkedIn doesn’t', () => {
    expect(parseLinkedInPosting(JOB.replace(/<div class="message-the-recruiter">.*?<\/div>/s, ''))?.poster).toBeUndefined();
  });
});

describe('the company page', () => {
  it('gives the website, size, people who work there and posts with their links', () => {
    const c = parseCompanyPage(COMPANY(), 'https://www.linkedin.com/company/acme-labs/')!;
    expect(c).toMatchObject({ name: 'Acme Labs', website: 'https://acme.example', size: '2-10 employees', headquarters: 'Pune' });
    expect(c.people.map((p) => p.name)).toEqual(['Ravi Test']); // not someone who liked a post
    expect(c.posts.map((p) => p.hiring)).toEqual([true, false, true, true]);
  });
  it('is not mistaken for a sign-in page', () => expect(parseCompanyPage('<h1>Join LinkedIn</h1>', 'x')).toBeNull());
  it('lists only recent hiring posts for the roles wanted', () => {
    const c = parseCompanyPage(COMPANY(), 'x')!;
    expect(relevantPosts([c], ['ai'], NOW).map((p) => p.url)).toEqual(['https://www.linkedin.com/posts/acme_activity-1']);
  });
  it('is read signed out, once a week, and stops at a rate limit', async () => {
    const fetcher = vi.fn(async (_u: string, init?: RequestInit) => (expect(init?.credentials).toBe('omit'), new Response(COMPANY())));
    vi.stubGlobal('fetch', fetcher);
    expect(companyPageUrl('https://in.linkedin.com/company/Acme-Labs?trk=1')).toBe('https://www.linkedin.com/company/acme-labs/');
    await companyPage('https://in.linkedin.com/company/Acme-Labs?trk=1');
    await companyPage('https://www.linkedin.com/company/acme-labs');
    expect(fetcher).toHaveBeenCalledTimes(1);
    await db.discovered.bulkPut(['a', 'b', 'c'].map((x) => row(x, { posting: { readAt: 1, description: '', companyUrl: `https://www.linkedin.com/company/${x}` } })));
    const limited = vi.fn(async () => new Response('', { status: 429 }));
    vi.stubGlobal('fetch', limited);
    expect(await readTopCompanies({ pauseMs: 0 })).toBe(0);
    expect(limited).toHaveBeenCalledTimes(1);
  });
});

describe('LinkedIn comes first', () => {
  it('keeps the details on the match after it is checked', async () => {
    vi.stubGlobal('fetch', async () => new Response(JOB));
    await db.discovered.put(row('4400000001', { screenedAt: 1 })); // checked by the previous version, which dropped them
    await screenMatches({ pauseMs: 0 });
    expect((await db.discovered.get('linkedin:4400000001'))?.posting?.poster?.name).toBe('Meera Test');
  });
  it('hands LinkedIn jobs over before better scores elsewhere', () => {
    const rows = [row('1', { score: 70 }), row('2', { id: 'internshala:2', source: 'internshala', url: 'https://internshala.com/2', score: 95 })];
    const ap = { enabled: true, autoApply: true, dailyLimit: 1 } as never;
    expect(pickAutoMatches(rows, [], { autopilot: ap }).map((j) => j.source)).toEqual(['linkedin']);
  });
  const search = { jobType: 'internship' as const, workModes: ['remote' as const], scope: 'india' as const, experience: 'fresher' as const, city: '', radiusKm: 25 as const, postedWithinDays: 7 as const };
  it('asks no other site when the user wants LinkedIn only', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 500 })));
    await patchSettings({ chosenRoles: ['AI Intern'], targetRoles: ['ai'], search: { ...search, linkedinOnly: true } });
    await db.discovered.put(row('9', { id: 'internshala:9', source: 'internshala', url: 'https://internshala.com/9' }));
    const urls: string[] = [];
    await runDiscover({ host: { fetchText: async (url) => (urls.push(url), { ok: true, status: 200, url, text: '' }), scrapeTab: vi.fn() } });
    expect(urls.length && urls.every((u) => u.includes('linkedin.com'))).toBe(true);
    expect(await db.discovered.count()).toBe(0);
  });
  it('says when LinkedIn cut the search short, and a LinkedIn-only retry leaves other sites’ jobs alone', async () => {
    const limit = vi.fn();
    const profile = { targets: ['ai'], queries: ['AI intern'], skills: [], locationPreference: 'india', smallTeamsOnly: false, search } as never;
    await expect(searchLinkedIn(profile, { fetchText: async (url) => ({ ok: false, status: 429, url, text: '' }), scrapeTab: vi.fn() }, { pauseMs: 0, backoffMs: 0, onLimit: limit })).rejects.toThrow(/limiting/);
    expect(limit).toHaveBeenCalled();
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 500 })));
    await patchSettings({ chosenRoles: ['AI Intern'], targetRoles: ['ai'], search });
    const host = { fetchText: async (url: string) => ({ ok: true, status: 200, url, text: '' }), scrapeTab: async () => ({ host: '', jobs: [] }) };
    await runDiscover({ host });
    await db.discovered.put(row('9', { id: 'internshala:9', source: 'internshala', url: 'https://internshala.com/9' }));
    await runDiscover({ host, only: 'linkedin' });
    expect(await db.discovered.count()).toBe(1);
  });
});
