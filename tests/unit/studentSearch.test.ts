// @vitest-environment jsdom
// The student flow: remote internships from the last week, fakes screened out, hiring posts the
// user opens on LinkedIn, and at most 100 companies a day.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/services/discover/sources/common', async (orig) => ({ ...((await orig()) as object), sleep: vi.fn(async () => undefined) }));
vi.mock('../../src/services/contacts/siteLookup', () => ({ lookupCompanySite: vi.fn(async (domain: string) => ({ domain, people: [], inboxes: [], githubMembers: [], pagesChecked: [], checkedAt: 0 })), getCachedLookup: vi.fn() }));
vi.mock('../../src/services/hookFinder', () => ({ findHooks: vi.fn(async () => []), hookForWriter: vi.fn() }));
vi.mock('../../src/services/gmail', () => ({ gmailConnected: vi.fn(async () => ({ email: 'a@gmail.com' })) }));
vi.mock('../../src/services/multiOutreach', async (orig) => ({
  ...((await orig()) as object),
  writeDrafts: vi.fn(async ({ recipients }: any) => recipients.map((r: any) => ({ recipient: r, subject: 'AI internship', body: `Hi ${r.name}, ${'I would like to talk about this work. '.repeat(8)}`, unverified: 0, factsCited: [], removed: [] }))),
}));

import { db, type DiscoveredJob, type UserSettings } from '../../src/db';
import { patchSettings } from '../../src/db/settings';
import { MAX_PER_DAY, pickAutoMatches } from '../../src/services/autopilot/auto';
import { enqueue } from '../../src/services/autopilot/queue';
import { processJob, type AutopilotHost } from '../../src/services/autopilot/run';
import { parseLinkedInPosts, postCompany, postRole } from '../../src/services/contacts/linkedinPosts';
import { PRESETS, presetPatch } from '../../src/services/discover/presets';
import { scoreJob } from '../../src/services/discover/rank';
import { screenMatches } from '../../src/services/discover/screen';
import { searchLinkedIn } from '../../src/services/discover/sources/linkedin';
import { getMatchProfile, searchDefaults } from '../../src/services/discover';

const card = (id: string, title: string, place: string) =>
  `<li><div data-entity-urn="urn:li:jobPosting:${id}"><h3 class="base-search-card__title">${title}</h3><h4 class="base-search-card__subtitle">Acme</h4><span class="job-search-card__location">${place}</span><time datetime="2026-12-24">2 days ago</time></div></li>`;
const posting = (description: string) =>
  `<h2 class="top-card-layout__title">AI Intern</h2><a class="topcard__org-name-link">Acme</a><span class="topcard__flavor--bullet">India</span><div class="show-more-less-html__markup">${description}</div>`;
const row = (id: string, over: Partial<DiscoveredJob> = {}): DiscoveredJob => ({ id: `linkedin:${id}`, source: 'linkedin', sourceLabel: 'LinkedIn', kind: 'job', title: 'AI Intern', company: `Co ${id}`, location: 'India', remote: true, url: `https://www.linkedin.com/jobs/view/${id}/`, tags: [], score: 80, matchReasons: [], status: 'new', firstSeenAt: 1, ...over });

beforeEach(async () => void (await Promise.all(db.tables.map((t) => t.clear()))));
afterEach(() => vi.unstubAllGlobals());

const useAiPreset = async () => patchSettings(presetPatch(PRESETS[0], searchDefaults({} as UserSettings)));

describe('AI internships, remote, last 7 days', () => {
  it('asks LinkedIn for exactly that and keeps remote jobs whose card only names a city', async () => {
    await useAiPreset();
    const profile = await getMatchProfile();
    const urls: string[] = [];
    const fetchText = async (url: string, init?: RequestInit) => {
      expect(init?.credentials).toBe('omit');
      urls.push(url);
      return { ok: true, status: 200, url, text: url.includes('start=0&') ? card('4400000001', 'AI/ML Intern', 'Kochi, Kerala, India') : '' };
    };
    const jobs = await searchLinkedIn(profile, { fetchText, scrapeTab: vi.fn() }, { pauseMs: 0 });
    const q = new URL(urls[0]).searchParams;
    expect([q.get('keywords'), q.get('f_JT'), q.get('f_WT'), q.get('f_TPR'), q.get('location')]).toEqual(['AI intern', 'I', '2', 'r604800', 'India']);
    expect(jobs[0]).toMatchObject({ remote: true, internship: true, location: 'Remote (Kochi, Kerala, India)' });
    expect(scoreJob(jobs[0], profile, Date.now())?.score).toBeGreaterThanOrEqual(60);
    expect(scoreJob({ ...jobs[0], title: 'HR Intern' }, profile, Date.now())).toBeNull();
  });
  it('keeps what it found when LinkedIn starts limiting requests', async () => {
    await useAiPreset();
    let n = 0;
    const fetchText = async (url: string) => (n++ ? { ok: false, status: 429, url, text: '' } : { ok: true, status: 200, url, text: Array.from({ length: 10 }, (_, i) => card(`44000000${10 + i}`, 'AI Intern', 'India')).join('') });
    expect(await searchLinkedIn(await getMatchProfile(), { fetchText, scrapeTab: vi.fn() }, { pauseMs: 0, backoffMs: 0 })).toHaveLength(10);
    expect(n).toBe(3); // one page, one wait and retry, then it stops
  });
});

describe('screening for fakes', () => {
  it('reads new LinkedIn matches logged-out, flags the fake one, and reads nothing twice', async () => {
    await db.discovered.bulkPut([row('4400000001'), row('4400000002'), row('4400000003', { status: 'saved' })]);
    const fetched: string[] = [];
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      expect(init?.credentials).toBe('omit');
      fetched.push(url);
      return new Response(posting(url.endsWith('2') ? 'Selected interns pay an enrollment fee of Rs 1999 to confirm the seat.' : 'Train and evaluate language models with our research team.'));
    });
    expect(await screenMatches({ pauseMs: 0 })).toEqual({ screened: 2, flagged: 1 });
    expect(await db.discovered.get('linkedin:4400000002')).toMatchObject({ scamLevel: 'risk', scamNote: expect.stringMatching(/Asks you to pay: “.*1999/) });
    expect((await db.discovered.get('linkedin:4400000001'))?.scamLevel).toBe('clear');
    expect(await screenMatches({ pauseMs: 0 })).toEqual({ screened: 0, flagged: 0 });
    expect(fetched).toHaveLength(2);
  });
  it('stops at a block and leaves the rest for the next search', async () => {
    await db.discovered.bulkPut([row('4400000001'), row('4400000002')]);
    const fetcher = vi.fn(async () => new Response('', { status: 429 }));
    vi.stubGlobal('fetch', fetcher);
    expect(await screenMatches({ pauseMs: 0 })).toEqual({ screened: 0, flagged: 0 });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});

describe('how many a day', () => {
  const ap = { enabled: true, sendEmails: true, submitForms: true, peoplePerCompany: 1, autoApply: true };
  const many = Array.from({ length: 150 }, (_, i) => row(String(4400000000 + i)));
  it('is 100 at most, or less when the user says so', () => {
    expect(pickAutoMatches(many, [], { autopilot: ap })).toHaveLength(MAX_PER_DAY);
    expect(pickAutoMatches(many, [], { autopilot: { ...ap, dailyLimit: 500 } })).toHaveLength(100);
    expect(pickAutoMatches(many, [], { autopilot: { ...ap, dailyLimit: 25 } })).toHaveLength(25);
  });
  it('never includes a fake or doubtful listing', () => {
    expect(pickAutoMatches([row('1', { scamLevel: 'risk' }), row('2', { scamLevel: 'caution' }), row('3', { scamLevel: 'clear' })], [], { autopilot: ap }).map((j) => j.company)).toEqual(['Co 3']);
  });
});

const post = (id: string, name: string, slug: string, headline: string, text: string, header = '') =>
  `<div class="feed-shared-update-v2" data-urn="urn:li:activity:${id}">${header}<div><a href="https://www.linkedin.com/in/${slug}?miniProfileUrn=x"><span><span>${name}</span></span></a><span>${headline}</span><span>2d •</span></div><div class="update-components-text"><span class="break-words">${text}</span></div><button><span>Like</span></button></div>`;
const PAGE = [
  post('7001', 'Priya Sharma', 'priya-s', 'Co-founder at Nimbus AI', 'We are hiring an AI/ML Intern (Remote)!<br>You will fine-tune LLMs for support tickets.<br>Send your resume to priya@nimbus.ai'),
  post('7002', 'Rahul Verma', 'rahul-v', 'HR Executive @ Zeta Labs | Hiring', 'Zeta Labs is hiring interns for our data team. Remote, 3 months. Comment interested and I will share the form.', '<div class="update-components-header"><a href="/in/someone-else">Someone Else</a> likes this</div>'),
  post('7003', 'Anil Kumar', 'anil', 'Final year student', "I'm actively looking for an AI internship. Any hiring leads or openings would help me a lot."),
  post('7004', 'Sara Khan', 'sara', 'Dreamer', 'Hiring AI interns, remote. Stipend 10k per month. DM me your resume today.'),
  post('7005', 'Dev Patel', 'dev', 'Student at IIT Delhi', 'Thrilled to share that I have joined Acme as an AI Intern! They are hiring, check their openings.'),
].join('');

describe('hiring posts on a LinkedIn page the user opened', () => {
  it('finds who is hiring, for what and where, and leaves out job seekers', () => {
    const { posts, noCompany } = parseLinkedInPosts(new DOMParser().parseFromString(PAGE, 'text/html'));
    expect(posts.map((p) => [p.title, p.company, p.poster.name, p.poster.email])).toEqual([
      ['AI/ML Intern', 'Nimbus AI', 'Priya Sharma', 'priya@nimbus.ai'],
      ['Intern', 'Zeta Labs', 'Rahul Verma', undefined],
    ]);
    expect(posts[0]).toMatchObject({ remote: true, url: 'https://www.linkedin.com/feed/update/urn:li:activity:7001/', poster: { role: 'Co-founder at Nimbus AI', profileUrl: 'https://www.linkedin.com/in/priya-s/' } });
    expect(noCompany).toBe(1);
  });
  it('reads roles and companies from ordinary wording', () => {
    expect(postRole('We’re looking for a Machine Learning Intern to join')).toBe('Machine Learning Intern');
    expect(postRole('Internship opportunity! 2 Backend Developer Interns needed')).toBe('Backend Developer Intern');
    expect(postCompany('Founder & CEO, Orbit Labs', 'x')).toBe('Orbit Labs');
    expect(postCompany('Builder', 'Join us at Orbit Labs. We are hiring', undefined)).toBe('Orbit Labs');
    expect(postCompany('Builder', 'we are hiring', 'orbit.dev')).toBe('Orbit');
    expect(postCompany('Builder', 'we are hiring')).toBeUndefined();
  });
});

describe('Autopilot on a hiring post', () => {
  const run = async (email?: string) => {
    vi.stubGlobal('fetch', async (u: string) => (String(u).includes('dns.google') ? new Response(JSON.stringify({ Status: 0, Answer: [{ data: '1 aspmx.l.google.com.' }] })) : new Response('', { status: 404 })));
    await patchSettings({ autopilot: { enabled: true, sendEmails: true, submitForms: true, peoplePerCompany: 3 } });
    const url = 'https://www.linkedin.com/feed/update/urn:li:activity:7001/';
    const [id] = [(await enqueue([{ url, title: 'AI Intern', company: 'Nimbus AI' }]), (await db.autopilot.toArray())[0].id)];
    await db.jobs.put({ id, url, title: 'AI Intern', company: 'Nimbus AI', location: 'Remote', description: 'We are hiring an AI Intern to fine-tune LLMs for support tickets. '.repeat(3), analyzedAt: 0, poster: { name: 'Priya Sharma', role: 'Co-founder', profileUrl: 'https://www.linkedin.com/in/priya-s/', email } });
    const host: AutopilotHost = { readPage: vi.fn(), sendEmail: vi.fn(async () => ({ draftId: 'd', threadId: 't' })), apply: vi.fn(), notify: vi.fn(), canReadAnySite: vi.fn(async () => true), sleep: vi.fn(async () => undefined) } as any;
    await processJob((await db.autopilot.get(id))!, host);
    return { host, row: (await db.autopilot.get(id))! };
  };
  it('emails the person who wrote it, prepares their LinkedIn note, and opens nothing on LinkedIn', async () => {
    const { host, row } = await run('priya@nimbus.ai');
    expect((host.sendEmail as any).mock.calls.map((c: any) => c[0].to)).toEqual(['priya@nimbus.ai']);
    expect(row).toMatchObject({ status: 'done', applied: true, companyDomain: 'nimbus.ai' });
    expect((await db.linkedinTasks.toArray()).map((t) => t.name)).toEqual(['Priya Sharma']);
    expect(host.readPage).not.toHaveBeenCalled();
    expect(host.apply).not.toHaveBeenCalled();
  });
  it('without a work email, leaves the LinkedIn note to the user', async () => {
    const { host, row } = await run('priya.hires@gmail.com');
    expect(host.sendEmail).not.toHaveBeenCalled();
    expect(row).toMatchObject({ status: 'needs-you', needs: 'Send the LinkedIn note' });
    expect(await db.linkedinTasks.count()).toBe(1);
  });
});
