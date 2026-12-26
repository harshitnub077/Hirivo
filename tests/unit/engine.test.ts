// @vitest-environment jsdom
// The search engine: other names for a role, internships and jobs apart, duplicates, reading the full
// posting, and learning from what the user saves and dismisses.
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('../../src/services/discover/sources/common', async (orig) => ({ ...((await orig()) as object), sleep: vi.fn(async () => undefined) }));

import { db, type DiscoveredJob, type UserSettings } from '../../src/db';
import { getSettings, patchSettings } from '../../src/db/settings';
import { pickAutoMatches } from '../../src/services/autopilot/auto';
import { dedupeKey, runDiscover, searchDefaults, searchQueries, spread } from '../../src/services/discover';
import { scoreJob, withPosting } from '../../src/services/discover/rank';
import { kindOf, relatedNames, yearsAsked } from '../../src/services/discover/roles';
import { linkedInSearchUrl } from '../../src/services/discover/sources/linkedin';
import { indeedUrls } from '../../src/services/discover/sources/portals';
import { unstopUrls } from '../../src/services/discover/sources/unstop';
import { tasteFrom } from '../../src/services/discover/taste';
import { titleHasTarget } from '../../src/services/targets';
import type { MatchProfile, RawJob } from '../../src/services/discover/types';

const NOW = Date.now();
const base = { jobType: 'both' as const, workModes: ['remote' as const], scope: 'india' as const, experience: 'fresher' as const, city: '', radiusKm: 25 as const, postedWithinDays: 7 as const };
const profile = (over: Partial<MatchProfile> = {}, search = {}): MatchProfile => ({ targets: ['ai'], queries: ['AI intern', 'AI'], skills: ['python', 'pytorch', 'sql'], locationPreference: 'india', smallTeamsOnly: false, ...over, search: { ...base, ...search } });
const raw = (over: Partial<RawJob> = {}): RawJob => ({ source: 'linkedin', sourceId: '1', sourceLabel: 'LinkedIn', title: 'AI Intern', company: 'Acme', location: 'Remote (India)', remote: true, url: 'https://www.linkedin.com/jobs/view/1/', tags: [], postedAt: NOW - 3_600_000, ...over });
const row = (over: Partial<DiscoveredJob> = {}): DiscoveredJob => ({ id: 'linkedin:1', source: 'linkedin', sourceLabel: 'LinkedIn', kind: 'job', title: 'AI Intern', company: 'Acme', location: 'Remote', remote: true, url: `https://www.linkedin.com/jobs/view/${over.id ?? 1}/`, tags: [], score: 70, matchReasons: ['Title matches “ai”'], status: 'new', firstSeenAt: 1, ...over });
beforeEach(async () => void (await Promise.all(db.tables.map((t) => t.clear()))));

describe('role names', () => {
  it('knows other names for a role, and counts them for less', () => {
    expect(relatedNames(['ai'])).toEqual(expect.arrayContaining(['machine learning', 'llm', 'nlp']));
    expect(relatedNames(['sales'])).toEqual([]);
    const own = scoreJob(raw(), profile(), NOW)!;
    const near = scoreJob(raw({ title: 'NLP Intern' }), profile(), NOW)!;
    expect(near.score).toBeLessThan(own.score);
    expect(near.score).toBeLessThan(60); // on its own, not enough for Automation
    expect(near.reasons[0]).toBe('Close to your role: “nlp”');
    expect(scoreJob(raw({ title: 'HR Intern' }), profile(), NOW)).toBeNull();
  });
  it('reads every spelling of a name', () => {
    expect(['Front-End Developer', 'Front end dev', 'FRONTEND'].every((t) => titleHasTarget(t, 'frontend'))).toBe(true);
    expect(titleHasTarget('Generative AI Engineer', 'gen ai')).toBe(true);
    expect(titleHasTarget('A.I. Researcher', 'ai')).toBe(true);
    expect(titleHasTarget('Email Marketing', 'ai')).toBe(false);
  });
});

describe('internships and jobs', () => {
  const settings = { chosenRoles: ['AI Intern'], targetRoles: ['ai'], search: base } as unknown as UserSettings;
  it('asks for each under its own name', () => {
    expect(searchQueries(settings, searchDefaults(settings), 1)).toEqual(['AI intern', 'AI']);
    const p = profile();
    expect(['AI intern', 'AI'].map((q) => new URL(linkedInSearchUrl(p, q)).searchParams.get('f_JT'))).toEqual(['I', 'F']);
    expect(indeedUrls(p).map((u) => new URL(u).searchParams.get('sc'))).toEqual(['0kf:jt(internship);', '0kf:jt(fulltime);']);
    expect(unstopUrls(p).map((u) => [new URL(u).searchParams.get('opportunity'), new URL(u).searchParams.get('searchTerm')])).toEqual([['internships', 'AI intern'], ['jobs', 'AI']]);
  });
  it('tells them apart by what the site says, then by the title', () => {
    expect([kindOf(row()), kindOf(row({ title: 'AI Engineer' })), kindOf(row({ title: 'AI Engineer', internship: true })), kindOf(row({ title: 'Internal Tools Engineer' }))]).toEqual(['internship', 'fulltime', 'internship', 'fulltime']);
  });
  it('keeps Automation to the kind the user allowed', () => {
    const jobs = [row(), row({ id: '2', title: 'AI Engineer', company: 'Beta' })];
    const on = { enabled: true, autoApply: true } as never;
    expect(pickAutoMatches(jobs, [], { autopilot: on })).toHaveLength(2);
    expect(pickAutoMatches(jobs, [], { autopilot: { ...(on as object), jobKind: 'internship' } as never }).map((j) => j.title)).toEqual(['AI Intern']);
  });
});

describe('duplicates and order', () => {
  it('sees one opening through small differences in how sites write it', () => {
    const key = dedupeKey(raw());
    expect(dedupeKey(raw({ title: 'AI Internship (Remote)', company: 'Acme Pvt. Ltd.' }))).toBe(key);
    expect(dedupeKey(raw({ title: 'AI Intern - 6 months' }))).toBe(key);
    expect(dedupeKey(raw({ title: 'AI Research Intern' }))).not.toBe(key);
    expect(dedupeKey(raw({ company: 'Acme Labs' }))).not.toBe(key);
  });
  it('does not let one company fill the top', () => {
    const jobs = [90, 89, 88, 87].map((score, i) => row({ id: `a${i}`, score })).concat(row({ id: 'b', company: 'Beta', score: 80 }));
    expect(spread(jobs).map((j) => j.id)).toEqual(['a0', 'a1', 'b', 'a2', 'a3']);
  });
});

describe('reading the full posting', () => {
  const read = (description: string, p = profile()) => withPosting(row({ posting: { readAt: 1, description } }), p);
  it('raises the score for skills in it, once however often it runs', () => {
    const once = read('You will use Python and PyTorch every day.');
    expect(once.score).toBe(80);
    expect(once.matchReasons).toEqual(['Title matches “ai”', 'Uses python, pytorch']);
    expect(withPosting(row({ ...once, posting: { readAt: 1, description: 'You will use Python and PyTorch every day.' } }), profile())).toEqual(once);
  });
  it('lowers it when it asks for years a student does not have', () => {
    expect(read('Minimum 3+ years of experience in ML.')).toMatchObject({ score: 45, matchReasons: ['Asks for 3+ years of experience', 'Title matches “ai”'] });
    expect(read('Minimum 3+ years of experience in ML.', profile({}, { experience: '2-5' })).score).toBe(70);
  });
  it('reads years about the candidate, not the company', () => {
    expect(['2-4 yrs experience', 'Experience: 0-1 years', 'Our team has 20 years of experience', 'Founded 10 years ago. Experience the culture', 'A 6 month internship'].map(yearsAsked)).toEqual([2, 0, undefined, undefined, undefined]);
  });
});

describe('learning from saves and dismissals', () => {
  it('moves similar jobs a little and never hides one', () => {
    const rows = [1, 2, 3].map((n) => row({ id: `s${n}`, title: 'Computer Vision Intern', company: `C${n}`, status: 'saved' })).concat([1, 2].map((n) => row({ id: `d${n}`, title: 'Annotation Intern', company: 'Labelers', status: 'dismissed' })));
    const taste = tasteFrom(rows);
    expect(taste({ title: 'Vision Intern', company: 'New Co' }).delta).toBeGreaterThan(0);
    expect(taste({ title: 'Computer Vision Engineer', company: 'New Co' }).reason).toBe('Like jobs you saved');
    expect(taste({ title: 'AI Intern', company: 'Labelers Pvt Ltd' })).toEqual({ delta: -15, reason: 'You passed on this company before' });
    expect(taste({ title: 'AI Intern', company: 'New Co' }).delta).toBe(0);
  });
});

describe('widening the search', () => {
  it('keeps the internships already found when jobs are added and LinkedIn is busy', async () => {
    vi.stubGlobal('fetch', async () => new Response('', { status: 500 }));
    const card = '<li><div data-entity-urn="urn:li:jobPosting:4400000001"><h3 class="base-search-card__title">AI Intern</h3><h4 class="base-search-card__subtitle">Acme</h4><span class="job-search-card__location">India</span><time>2 hours ago</time></div></li>';
    const host = (status: number) => ({ fetchText: async (url: string) => ({ ok: status === 200 && url.includes('linkedin') && url.includes('start=0'), status: url.includes('linkedin') ? status : 500, url, text: card }), scrapeTab: async () => ({ host: '', jobs: [] }) });
    await patchSettings({ chosenRoles: ['AI Intern'], targetRoles: ['ai'], search: { ...base, jobType: 'internship' } });
    await runDiscover({ host: host(200) });
    expect(await db.discovered.count()).toBe(1);
    await patchSettings({ search: { ...(await getSettings()).search!, jobType: 'both' } });
    await runDiscover({ host: host(429), force: true });
    expect((await db.discovered.toArray()).map((j) => j.title)).toEqual(['AI Intern']);
    await patchSettings({ search: { ...(await getSettings()).search!, jobType: 'fulltime' } });
    await runDiscover({ host: host(429), force: true });
    expect(await db.discovered.count()).toBe(0);
  }, 30_000);
});
