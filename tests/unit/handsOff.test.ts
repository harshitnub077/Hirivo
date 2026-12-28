// @vitest-environment jsdom
// Automation without the user: what it picks first, where it may apply, and the one place where the
// user answers a question once so every waiting application can finish.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db, type AutopilotJob, type DiscoveredJob } from '../../src/db';
import { getSettings, patchSettings } from '../../src/db/settings';
import { decide, type Question } from '../../src/content/formEngine';
import { openQuestions, ownWriting, rememberAnswers, resumeAnswered, savedAnswers } from '../../src/services/answerMemory';
import { pickAutoMatches } from '../../src/services/autopilot/auto';
import { canApplyAt, finishesAlone, portalOf } from '../../src/services/autopilot/hosts';
import { enqueue, mayAct, nextQueued, pauseAll } from '../../src/services/autopilot/queue';
import { needFrom } from '../../src/services/jobNeed';
import { runQueue, type AutopilotHost } from '../../src/services/autopilot/run';
import { bestMatch } from '../../src/services/autopilot/resolve';
import { buildFillProfile, fillJobContext, phoneParts } from '../../src/services/formAutofill';
import type { UserSettings } from '../../src/db';

const NOW = Date.now();
const match = (id: string, over: Partial<DiscoveredJob> = {}): DiscoveredJob => ({ id, source: 'boards', sourceLabel: '', kind: 'job', title: 'AI Intern', company: `Co ${id}`, location: 'Remote', remote: true, url: `https://x.dev/${id}`, tags: [], score: 70, matchReasons: [], status: 'new', firstSeenAt: NOW, ...over });
const held = (id: string, over: Partial<AutopilotJob> = {}): AutopilotJob => ({ id, url: `https://${id}`, title: 'AI Intern', company: id, status: 'needs-you', steps: [], emailed: [], auto: true, createdAt: NOW, updatedAt: NOW, asks: [{ label: 'T-shirt size?', kind: 'text', options: [] }], asksOnly: true, ...over });
const on = { autopilot: { enabled: true, sendEmails: true, autoSubmit: true, peoplePerCompany: 1, autoApply: true } };

beforeEach(() => Promise.all([db.autopilot.clear(), db.answers.clear(), db.discovered.clear(), db.jobs.clear()]));

describe('what it takes first', () => {
  it('applications it can finish without the user, then LinkedIn, then the best score', () => {
    const rows = [match('site', { score: 95 }), match('li', { source: 'linkedin', url: 'https://www.linkedin.com/jobs/view/1/' }), match('lever', { url: 'https://jobs.lever.co/a/1', score: 61 }), match('via', { source: 'linkedin', url: 'https://www.linkedin.com/jobs/view/2/', score: 60, posting: { readAt: 1, description: '', applyUrl: 'https://jobs.ashbyhq.com/b/2' } })];
    expect(pickAutoMatches(rows, [], on, NOW).map((j) => j.id)).toEqual(['via', 'lever', 'li', 'site']);
  });
  it('leaves a job named in a stranger’s post to the user, unless it is on a real hiring system', () => {
    expect(pickAutoMatches([match('p', { source: 'web' }), match('q', { source: 'web', url: 'https://jobs.lever.co/q/1' })], [], on, NOW).map((j) => j.id)).toEqual(['q']);
  });
});

describe('where it may apply', () => {
  it('on hiring systems always, on company sites once allowed, on portals and chat links never', () => {
    expect(canApplyAt('https://jobs.lever.co/a/1', false)).toBe(true);
    expect(canApplyAt('https://careers.acme.dev/1', false)).toBe(false);
    expect(canApplyAt('https://careers.acme.dev/1', true)).toBe(true);
    for (const u of ['https://www.linkedin.com/jobs/view/1', 'https://www.naukri.com/x', 'https://internshala.com/x', 'https://forms.gle/x', 'https://t.me/x', 'http://acme.dev/1', 'javascript:alert(1)']) expect(canApplyAt(u, true)).toBe(false);
    expect(portalOf('https://in.indeed.com/viewjob')).toBe('Indeed');
    expect(finishesAlone('https://acme.wd5.myworkdayjobs.com/1')).toBe(false); // needs an account
  });
});

describe('answer once', () => {
  it('lists each open question once, most waited-for first', async () => {
    await db.autopilot.bulkPut([held('a'), held('b', { asks: [{ label: 'T-Shirt Size', kind: 'text', options: [] }, { label: 'Own laptop?', kind: 'radio', options: ['Yes', 'No'] }] })]);
    expect((await openQuestions()).map((q) => [q.label, q.companies])).toEqual([['T-shirt size?', ['a', 'b']], ['Own laptop?', ['b']]]);
  });
  it('finishes the applications that waited only for that answer', async () => {
    await db.autopilot.bulkPut([held('a'), held('consent', { asksOnly: false }), held('open', { tabId: 5 }), held('current'), held('done', { applied: true }), held('two', { asks: [{ label: 'T-shirt size?', kind: 'text', options: [] }, { label: 'Own laptop?', kind: 'radio', options: [] }] })]);
    await rememberAnswers([{ label: 'T-shirt size?', value: 'M' }]);
    expect(await resumeAnswered('current')).toBe(1);
    expect((await db.autopilot.where('status').equals('queued').toArray()).map((j) => j.id)).toEqual(['a']);
    expect((await openQuestions()).map((q) => q.label)).toEqual(['Own laptop?']);
  });
});

describe('questions live forms asked', () => {
  const settings = { userFullName: 'A B', userEmail: 'a@b.dev', country: 'India', yearsExperience: 1, linkedinUrl: 'https://www.linkedin.com/in/a', languages: 'English, Hindi' } as unknown as UserSettings;
  const ask = (label: string, kind: Question['kind'] = 'text', options: string[] = []) => decide({ id: 'q', kind, label, required: true, options, inputType: 'text', answered: false, els: [] }, buildFillProfile(settings), { company: 'RWS', ...fillJobContext(settings) });
  it.each<[string, Question['kind'], string[], string | string[]]>([
    ['Are you 18+ years old?', 'radio', ['Yes', 'No'], 'Yes'],
    ['What country do you currently live in?', 'text', [], 'India'],
    ['Are you currently based out of the Netherlands?', 'combobox', ['Yes', 'No'], 'No'],
    ['Are you located in India?', 'yesno', ['Yes', 'No'], 'Yes'],
    ['Linkedin', 'textarea', [], 'https://www.linkedin.com/in/a'],
  ])('%s', (label, kind, options, fill) => expect(ask(label, kind, options)).toMatchObject({ fill }));
  it('leaves an answer the employer wants written without AI', () => {
    for (const l of ['Why us? Write it yourself.', 'Describe a project. Please do not use ChatGPT.', 'AI-generated answers will be rejected: why this role?']) expect(ask(l, 'textarea')).toMatchObject({ leave: expect.stringMatching(/without AI/) });
    expect(ask('Do you have experience using AI tools?', 'textarea')).toEqual({ ask: true });
  });
  it('doesn’t answer a language level with a list of languages', () => {
    expect(ask('Your English proficiency level (A1–C2)')).toEqual({ ask: true });
  });
});

describe('one summary instead of a notification per company', () => {
  it('says what was done and what is left', async () => {
    await patchSettings({ autopilot: { ...on.autopilot, sendEmails: false, linkedinNotes: false } });
    await db.facts.put({ id: 'FACT-01', claim: 'Built a thing', category: 'PROJECT', sourceSnippet: '', verified: true });
    vi.stubGlobal('fetch', async (u: string) => (String(u).includes('/boards/acme/jobs/1') ? new Response(JSON.stringify({ title: 'AI Intern', company_name: 'Acme', location: { name: 'Remote' }, content: `<p>${'Build models in Python. '.repeat(20)}</p>`, first_published: new Date().toISOString() })) : new Response('{}', { status: 404 })));
    await db.autopilot.put(held('job-boards.greenhouse.io/acme/jobs/1', { url: 'https://job-boards.greenhouse.io/acme/jobs/1', company: 'Acme', status: 'queued', asks: undefined, asksOnly: undefined, force: true }));
    const notes: string[] = [];
    const host = {
      readPage: async () => null,
      sendEmail: vi.fn(),
      apply: async () => ({ status: 'needs-you', filled: 5, written: 0, needs: 'Answer 1 required question, then press Submit', left: [{ label: 'T-shirt size?', required: true, once: true, kind: 'text', options: [] }] }),
      notify: async (t: string, m: string) => void notes.push(`${t} | ${m}`),
      canReadAnySite: async () => false,
      sleep: async () => undefined,
    } as unknown as AutopilotHost;
    await runQueue(host);
    vi.unstubAllGlobals();
    expect(notes).toEqual(['1 application waiting for you | 1 application needs one more thing from you; 1 question to answer once, in Hirivo → Home.']);
    expect((await openQuestions())[0]).toMatchObject({ label: 'T-shirt size?', companies: ['Acme'] });
  });
});

describe('Pause, and one job at a time', () => {
  const job = (n: string) => ({ url: `https://jobs.lever.co/${n}/1`, title: 'AI Intern', company: n });
  beforeEach(() => patchSettings({ autopilot: { ...on.autopilot } }));
  it('works on what the user handed over before what it took by itself', async () => {
    await enqueue([job('auto1'), job('auto2')], { auto: true });
    await enqueue([job('mine')]);
    expect((await nextQueued())?.company).toBe('mine');
    await db.autopilot.delete('jobs.lever.co/mine/1');
    await enqueue([job('auto2')]); // asked for by name: no longer waits its turn
    expect((await nextQueued())?.company).toBe('auto2');
  });
  it('does one job while paused, and nothing else', async () => {
    await enqueue([job('auto1')], { auto: true });
    await pauseAll();
    expect(await nextQueued()).toBeUndefined();
    await enqueue([job('mine')], { solo: true });
    expect((await nextQueued())?.company).toBe('mine');
    expect([await mayAct('jobs.lever.co/mine/1'), await mayAct('jobs.lever.co/auto1/1')]).toEqual([true, false]);
    await pauseAll();
    expect([await mayAct('jobs.lever.co/mine/1'), await nextQueued()]).toEqual([false, undefined]);
  });
  it('stops the job in hand before anything is sent, and picks it up later', async () => {
    vi.stubGlobal('fetch', async (u: string) => (String(u).includes('/boards/acme/jobs/1') ? new Response(JSON.stringify({ title: 'AI Intern', company_name: 'Acme', location: { name: 'Remote' }, content: `<p>${'Build models in Python. '.repeat(20)}</p>`, first_published: new Date().toISOString() })) : new Response('{}', { status: 404 })));
    await enqueue([{ url: 'https://job-boards.greenhouse.io/acme/jobs/1', title: 'AI Intern', company: 'Acme' }], { force: true });
    const apply = vi.fn(async () => ({ status: 'submitted', filled: 5, written: 0, left: [] }));
    const host = { readPage: async () => null, sendEmail: vi.fn(), apply, open: async () => pauseAll(), close: async () => undefined, notify: async () => undefined, canReadAnySite: async () => false, sleep: async () => undefined } as unknown as AutopilotHost;
    await runQueue(host);
    expect(apply).not.toHaveBeenCalled();
    expect(await db.autopilot.get('job-boards.greenhouse.io/acme/jobs/1')).toMatchObject({ status: 'queued' });
    await patchSettings({ autopilot: { ...on.autopilot } });
    await runQueue({ ...host, open: async () => undefined });
    vi.unstubAllGlobals();
    expect(apply).toHaveBeenCalledTimes(1);
    expect(await db.autopilot.get('job-boards.greenhouse.io/acme/jobs/1')).toMatchObject({ status: 'done', applied: true });
  });
});

describe('what a job needs', () => {
  const about = { skills: ['Python', 'SQL'], facts: [{ claim: 'Built dashboards in Python' }] };
  it.each([
    ['Data Intern', '• You will analyse product usage with SQL and Python, reporting to the head of data who sits in Pune', 'someone to analyse product usage with SQL and Python'],
    ['Data Intern', 'Competitive salary and benefits.\nExperience with SQL, Python', 'experience with SQL and Python'],
    ['Data Intern', 'We are a passionate team with great culture. Free lunch and health insurance.', undefined],
  ])('%s: %s', (title, description, asks) => expect(needFrom({ title, description }, about).asksFor).toBe(asks));
});

describe('learning from forms', () => {
  it('fills blanks in the profile, never overwrites it, and keeps examples apart', async () => {
    await db.answers.clear();
    await patchSettings({ noticePeriod: 'Immediately', preferredLocation: '' });
    await rememberAnswers([
      { label: 'Notice period', value: '15 days', corrected: true, field: 'noticePeriod' },
      { label: 'Location (City)', value: 'Pune, Maharashtra, India', field: 'preferredLocation' },
      { label: 'Why us?', value: 'x'.repeat(90), example: 'Acme' },
    ]);
    expect(await getSettings()).toMatchObject({ noticePeriod: 'Immediately', preferredLocation: 'Pune, Maharashtra, India' });
    expect((await savedAnswers()).map((a) => a.label).sort()).toEqual(['Location (City)', 'Notice period']);
    expect((await ownWriting()).map((a) => a.example)).toEqual(['Acme']);
  });
  it('stops opening more by itself once eight wait for a yes', async () => {
    await db.autopilot.clear();
    await patchSettings({ autopilot: { ...on.autopilot } });
    await db.autopilot.bulkPut(Array.from({ length: 8 }, (_, i) => ({ ...held(`r${i}`), ready: true, tabId: i + 1 })));
    await enqueue([{ url: 'https://jobs.lever.co/a/1', title: 'AI Intern', company: 'A' }], { auto: true });
    expect(await nextQueued()).toBeUndefined();
    await enqueue([{ url: 'https://jobs.lever.co/b/1', title: 'AI Intern', company: 'B' }]);
    expect((await nextQueued())?.company).toBe('B');
    await db.autopilot.update('r0', { status: 'done' });
    await db.autopilot.delete('jobs.lever.co/b/1');
    expect((await nextQueued())?.company).toBe('A');
  });
});

describe('finding the real form', () => {
  const roles = (...t: string[]) => t.map((title, i) => ({ title, url: `https://x/${i}` }));
  it('takes the closest title, and none on a toss-up', () => {
    expect(bestMatch(roles('Machine Learning Intern, PhD', 'Machine Learning Intern, Masters'), 'Machine Learning Intern, Masters')?.url).toBe('https://x/1');
    expect(bestMatch(roles('Machine Learning Intern, Ads', 'Machine Learning Intern, Search'), 'Machine Learning Intern')).toBeUndefined();
    expect(bestMatch(roles('Sales Intern'), 'AI Intern')).toBeUndefined();
  });
});

describe('phone numbers and cities', () => {
  it.each([
    ['9876543210', '', '+91 9876543210', '9876543210', '+91'],
    ['09876543210', '+91', '+91 9876543210', '9876543210', '+91'],
    ['919876543210', '', '+91 9876543210', '9876543210', '+91'],
    ['+91 98765 43210', '', '+91 98765 43210', '9876543210', '+91'],
    ['+44 7700 900123', '', '+44 7700 900123', '7700900123', '+44'],
    ['', '+91', '', '', '+91'],
  ])('%s', (raw, dial, full, local, code) => expect(phoneParts(raw, dial)).toEqual({ full, local, dial: code }));
  it('knows a country is not a city, and a city by its other name', () => {
    const p = (preferredLocation: string) => buildFillProfile({ preferredLocation, userPhone: '9876543210' } as UserSettings);
    expect(p('India')).toMatchObject({ city: '', country: 'India', dialCode: '+91' });
    expect(p('Bangalore').cityNames).toEqual(expect.arrayContaining(['Bangalore', 'Bengaluru']));
  });
});
