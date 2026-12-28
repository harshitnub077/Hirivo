// @vitest-environment jsdom
// Connections the user can message for an internship, and the search every screen shares.
import 'fake-indexeddb/auto';
import { strToU8, zipSync } from 'fflate';
import { beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('../../src/services/discover/sources/common', async (orig) => ({ ...((await orig()) as object), sleep: vi.fn(async () => undefined) }));
const llm = vi.hoisted(() => vi.fn());
vi.mock('../../src/llm/router', () => ({ routeLLMRequest: llm }));

import { db, type DiscoveredJob, type LinkedInConnection, type ResumeFact, type UserSettings } from '../../src/db';
import { getSettings, patchSettings } from '../../src/db/settings';
import { handledPeople, addFromPage, markMessaged, rankNetwork, readConnectionsFile, saveConnections, sentToday, skipPerson, wantedPhrase } from '../../src/services/network';
import { parseOwnConnections } from '../../src/services/contacts/ownConnections';
import { sendNow } from '../../src/services/networkEmail';
import { callCompany, callName, RESUME_ATTACHED, setAttached, versionsFor, writeFresh } from '../../src/services/networkMessages';
import { dailyCapStatus } from '../../src/services/outreach';
import { runDiscover } from '../../src/services/discover';
import { isSearching, runSearch } from '../../src/services/discover/session';

const person = (fullName: string, position: string, company: string): LinkedInConnection => ({ id: fullName, firstName: fullName.split(' ')[0], lastName: fullName.split(' ')[1] || '', fullName, company, companyNormalized: company.toLowerCase(), position, email: '', connectedOn: '01 Jan 2026', url: `https://www.linkedin.com/in/${fullName.toLowerCase().replace(' ', '-')}` });
const opening = (company: string, title = 'AI/ML Intern', over: Partial<DiscoveredJob> = {}) => ({ id: company, source: 'linkedin', sourceLabel: 'LinkedIn', kind: 'job', title, company, location: 'Remote', remote: true, url: 'https://example.com', tags: [], score: 80, matchReasons: [], status: 'new', firstSeenAt: 1, ...over }) as DiscoveredJob;
const settings = { chosenRoles: ['AI Intern'], targetRoles: ['ai'], search: { jobType: 'internship', workModes: ['remote'] }, userFullName: 'Asha Rao' } as unknown as UserSettings;
const facts = [{ id: 'FACT-01', claim: 'Built a retrieval chatbot in Python used by 400 students', category: 'PROJECT', verified: true }] as unknown as ResumeFact[];

beforeEach(async () => void (await Promise.all(db.tables.map((t) => t.clear()))));

describe('reading the connections file', () => {
  const csv = 'Notes:\n"When exporting…"\n\nFirst Name,Last Name,URL,Email Address,Company,Position,Connected On\nPriya,Shah,https://www.linkedin.com/in/priya,,"Acme Labs, Inc.",Co-Founder,01 Jan 2026\n';
  it('takes the CSV or the zip LinkedIn sends', () => {
    expect(readConnectionsFile('Connections.csv', strToU8(csv))[0]).toMatchObject({ fullName: 'Priya Shah', company: 'Acme Labs, Inc.', position: 'Co-Founder' });
    expect(readConnectionsFile('export.zip', zipSync({ 'Profile.csv': strToU8('x'), 'Connections.csv': strToU8(csv) }))).toHaveLength(1);
    expect(() => readConnectionsFile('export.zip', zipSync({ 'Profile.csv': strToU8('x') }))).toThrow(/tick “Connections”/);
  });
  it('replaces the old list instead of adding to it', async () => {
    await saveConnections([person('Old Friend', 'CEO', 'Gone')]);
    await saveConnections([person('New Friend', 'CEO', 'Here')]);
    expect((await db.connections.toArray()).map((c) => c.fullName)).toEqual(['New Friend']);
  });
});

describe("since LinkedIn's file stopped saying where people work", () => {
  const now = 'First Name,Last Name,URL,Connected On\nPriya,Shah,https://www.linkedin.com/in/priya,01 Jan 2026\nRavi,Rao,https://www.linkedin.com/in/ravi,02 Jan 2026\n';
  it('keeps what an older file said, and when people last wrote', async () => {
    await saveConnections([{ ...person('Priya Shah', 'Founder', 'Acme'), url: 'https://www.linkedin.com/in/Priya/', email: 'p@acme.in' }]);
    const zip = zipSync({ 'Connections.csv': strToU8(now), 'messages.csv': strToU8('CONVERSATION ID,CONVERSATION TITLE,FROM,SENDER PROFILE URL,TO,RECIPIENT PROFILE URLS,DATE,SUBJECT,CONTENT,FOLDER\n1,,Priya Shah,https://www.linkedin.com/in/priya,Me,https://www.linkedin.com/in/me,2026-06-01 10:00:00 UTC,,"Hi, all\ngood ""here""?",INBOX\n') });
    await saveConnections(readConnectionsFile('x.zip', zip));
    const [priya, ravi] = (await db.connections.toArray()).sort((a, b) => a.fullName.localeCompare(b.fullName));
    expect(priya).toMatchObject({ company: 'Acme', position: 'Founder', email: 'p@acme.in', lastTalked: Date.UTC(2026, 5, 1, 10) });
    expect(ravi).toMatchObject({ company: '', position: '' });
    expect(JSON.stringify(priya)).not.toContain('good');
  });
  it('fills in jobs from the connections page the user has open', async () => {
    await saveConnections(readConnectionsFile('c.csv', strToU8(now)));
    const li = (slug: string, name: string, headline: string, extra = '') => `<li><a href="https://www.linkedin.com/in/${slug}/"><span>${name}</span></a><p>${headline}</p>${extra}</li>`;
    const doc = new DOMParser().parseFromString(`<ul>${li('ravi', 'Ravi Rao', 'HR Manager at Beta | Hiring interns', '<time>Connected on January 2, 2026</time>')}${li('priya', 'Priya Shah', 'Founder @ Lantern, ex-Google')}</ul>`, 'text/html');
    expect(await addFromPage(parseOwnConnections(doc, 'https://www.linkedin.com/mynetwork/invite-connect/connections/'))).toEqual({ read: 2, withJob: 2 });
    const r = rankNetwork(await db.connections.toArray(), [], 'AI Intern', new Set());
    expect(r.map((p) => [p.person.fullName, p.group, p.person.company])).toEqual([['Priya Shah', 'founder', 'Lantern'], ['Ravi Rao', 'recruiter', 'Beta']]);
    // In a general search, only people marked 1st are the user's own.
    expect(parseOwnConnections(doc, 'https://www.linkedin.com/search/results/people/?keywords=x')).toEqual([]);
  });
  it('reads an address from the contact info the user opened', () => {
    const doc = new DOMParser().parseFromString('<main><section><h1>Ravi Rao</h1><div class="text-body-medium break-words">HR Manager at Beta</div></section></main><a href="mailto:Ravi@beta.in">x</a>', 'text/html');
    expect(parseOwnConnections(doc, 'https://www.linkedin.com/in/ravi/overlay/contact-info/')).toEqual([{ name: 'Ravi Rao', profileUrl: 'https://www.linkedin.com/in/ravi/', headline: 'HR Manager at Beta', email: 'ravi@beta.in' }]);
  });
});

describe('email to a connection', () => {
  const mail = { to: 'priya@acme.in', subject: 'Hello', body: 'Hi Priya', attach: false };
  it('sends from the connected Gmail, counts it, and never writes to the same address twice', async () => {
    await patchSettings({ gmail: { clientId: 'c', clientSecret: 's', email: 'me@gmail.com', accessToken: 't', expiresAt: Date.now() + 3600_000, connectedAt: 0 } });
    const calls: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => (calls.push(url.replace(/.*users\/me/, '')), new Response(JSON.stringify({ id: 'd1', threadId: 'th1', message: { id: 'm1', threadId: 'th1' } }))));
    const ids = await sendNow(mail);
    expect([calls, ids]).toEqual([['/drafts', '/drafts/send'], { draftId: 'd1', threadId: 'th1' }]);
    const [p] = rankNetwork([person('Priya Shah', 'Founder', 'Acme')], [], 'AI Intern', new Set());
    await markMessaged(p, mail.body, settings, { ...mail, ...ids });
    expect((await db.outreach.toArray())[0]).toMatchObject({ channel: 'email', recipientEmail: 'priya@acme.in', gmailThreadId: 'th1' });
    expect([(await dailyCapStatus()).used, await sentToday(), (await handledPeople()).has(p.key)]).toEqual([1, 0, true]);
    await expect(sendNow(mail)).rejects.toThrow(/already emailed/);
    expect(calls).toHaveLength(2);
  });
  it('refuses a broken address before touching Gmail', async () => {
    await expect(sendNow({ ...mail, to: 'priya' })).rejects.toThrow(/doesn’t look right/);
  });
});

describe('who to message', () => {
  const people = [person('Priya Shah', 'Co-Founder', 'Acme'), person('Ravi Rao', 'HR Manager', 'Beta'), person('Nina Das', 'Software Engineer', 'Nimbus Labs Pvt. Ltd.'), person('Om Jain', 'Head of Machine Learning', 'Gamma'), person('Zed Ali', 'Accountant', 'Delta'), person('Ira Sen', 'Founder', 'Self-employed'), person('Lee Roy', "Founder's Office Associate", 'Acme'), person('Meg Paul', 'Engineer', 'Metadata')];
  it('keeps founders, HR, managers in the field and people where there is an opening, openings first', () => {
    const r = rankNetwork(people, [opening('Nimbus Labs'), opening('Meta')], 'AI Intern', new Set());
    expect(r.map((p) => [p.person.fullName, p.group])).toEqual([['Nina Das', 'insider'], ['Priya Shah', 'founder'], ['Om Jain', 'manager'], ['Ravi Rao', 'recruiter']]);
    expect(r[0].opening?.title).toBe('AI/ML Intern');
  });
  it('never points at a job that looks fake, nor at anyone already handled', async () => {
    const fake = rankNetwork(people, [opening('Nimbus Labs', 'AI Intern', { scamLevel: 'risk' })], 'AI Intern', new Set());
    expect(fake.some((p) => p.person.fullName === 'Nina Das')).toBe(false);
    await skipPerson(fake[0], settings);
    expect(rankNetwork(people, [], 'AI Intern', await handledPeople()).some((p) => p.key === fake[0].key)).toBe(false);
  });
});

describe('the message', () => {
  const write = (p: Parameters<typeof versionsFor>[0], o = {}, set = settings) => versionsFor(p, set, facts, o);
  const nina = { person: person('Nina Das', 'Software Engineer', 'Nimbus Labs Pvt. Ltd.'), group: 'insider' as const, opening: opening('Nimbus Labs') };
  it('gives each person several, all naming the real opening and one resume fact', () => {
    const all = write(nina);
    expect(all.map((v) => v.id)).toEqual(['refer', 'who', 'team']);
    expect(new Set(all.map((v) => v.text)).size).toBe(3);
    for (const v of all) expect(v.text).toMatch(/^Hi Nina,[\s\S]*Nimbus Labs[\s\S]*AI\/ML Intern role|AI\/ML Intern role[\s\S]*Nimbus Labs/);
    expect(all[0].text).toContain('I built a retrieval chatbot in Python used by 400 students.');
    expect(all.map((v) => v.text + v.email).join()).not.toMatch(/undefined|Pvt|\[FACT|null|\{/);
  });
  const post = (title: string, description: string, over = {}) => ({ ...nina, opening: opening('Nimbus Labs', title, { posting: { readAt: 1, description }, ...over } as Partial<DiscoveredJob>) });
  const words = (s: string) => s.split(/\s+/).length;
  it('says what this job needs and only the resume lines that answer it', () => {
    const more = [...facts, { id: 'FACT-02', claim: 'Cut checkout page load time 38% by moving to React Server Components', category: 'METRIC', verified: true }] as unknown as ResumeFact[];
    const set = { ...settings, skills: ['Python', 'React'], userCollege: 'IIT Roorkee', degree: 'B.Tech, Computer Science', graduationYear: '2099', earliestStart: '2 weeks', githubUrl: 'https://github.com/a' } as UserSettings;
    const [ml] = versionsFor(post('AI/ML Intern', 'About us\n• Build and evaluate retrieval pipelines over our support documents\n• Communication skills'), set, more);
    expect(ml.text).toContain('The post asks for someone to build and evaluate retrieval pipelines over your support documents.');
    expect(ml.text).toContain('retrieval chatbot');
    expect(ml.text).not.toContain('checkout');
    expect(ml.text).toContain("I'm studying B.Tech in Computer Science at IIT Roorkee and graduate in 2099.");
    const [web] = versionsFor(post('Frontend Intern', '• Improve the performance of our web app in React'), set, more);
    expect(web.text).toContain('checkout');
    const [other] = versionsFor(post('Marketing Intern', '• Plan and write social media campaigns for launches'), set, more);
    expect(other.text).toContain('social media campaigns');
    expect(other.text).not.toMatch(/checkout|chatbot/); // nothing related, so nothing claimed
    for (const v of [ml, web]) for (const t of [v.text, v.email]) expect(words(t)).toBeGreaterThan(60), expect(words(t)).toBeLessThan(135);
    expect(words(versionsFor(post('AI/ML Intern', '• Build retrieval pipelines'), set, more, { length: 'brief' })[0].text)).toBeLessThan(50);
  });
  it('knows when the user has already applied, and puts that job first', () => {
    const [p] = rankNetwork([person('Nina Das', 'Software Engineer', 'Nimbus Labs')], [opening('Nimbus Labs', 'ML Intern', { id: 'a', score: 90 }), opening('Nimbus Labs', 'AI Intern', { id: 'b', score: 60, status: 'applied' })], 'AI Intern', new Set());
    expect([p.opening?.id, p.openings?.map((o) => o.id)]).toEqual(['b', ['b', 'a']]);
    expect(versionsFor(p, settings, facts)[0].text).toContain("I've applied for the AI Intern role at Nimbus Labs.");
  });
  it('claims no opening, date or shared past the file does not show', () => {
    const [ask] = versionsFor({ person: { ...person('Priya Shah', 'Founder', 'Acme'), connectedOn: '' }, group: 'founder' }, settings, []);
    expect(wantedPhrase(settings)).toBe('remote AI internship');
    expect(ask.text).toMatch(/for a remote AI internship|find a remote AI internship/);
    expect(ask.text).not.toMatch(/hiring for|is hiring|connected|spoke|messaged/);
    expect(ask.email).toContain("We're connected on LinkedIn.");
  });
  it('says the resume is attached only when it is', () => {
    const on = write(nina, { attached: true })[0].email;
    expect(on).toContain(RESUME_ATTACHED);
    expect(setAttached(on, false)).not.toContain('attached');
    expect(write(nina)[0].email).not.toContain('attached');
  });
  it('uses the names people go by', () => {
    expect(['Dr. OM JAIN 🚀', 'S. Nina Das', 'priya (she/her)', 'K.R. Rao, PhD'].map(callName)).toEqual(['Om', 'Nina', 'Priya', 'Rao']);
    expect(['ACME LABS PVT. LTD.', 'Tessel (YC W25)', 'IBM', 'Beta, Inc.'].map(callCompany)).toEqual(['Acme Labs', 'Tessel', 'IBM', 'Beta']);
  });
  it('drops anything the AI makes up, and keeps the ask', async () => {
    llm.mockResolvedValueOnce({ content: JSON.stringify({ message: 'I saw the AI/ML Intern role at Nimbus Labs and want to apply. I built a retrieval chatbot in Python used by 400 students [FACT-01]. I led a team of 12 engineers at Google.\n\nWould you be open to referring me?' }) });
    const text = await writeFresh(nina, write(nina)[0], 'text', settings, facts);
    expect(text).toMatch(/^Hi Nina,\n\nI saw the AI\/ML Intern role[\s\S]*open to referring me\?\n\nThanks,\nAsha Rao$/);
    expect(text).not.toMatch(/Google|FACT/);
    llm.mockResolvedValueOnce({ content: '{"message":"Hi [Name], hope you are well"}' });
    await expect(writeFresh(nina, write(nina)[0], 'text', settings, facts)).rejects.toThrow(/Yours is unchanged/);
  });
  it('is tracked for a reply without using up the email limit', async () => {
    const [p] = rankNetwork([person('Priya Shah', 'Founder', 'Acme')], [], 'AI Intern', new Set());
    await markMessaged(p, 'Hi', settings);
    expect((await db.outreach.toArray())[0]).toMatchObject({ channel: 'linkedin', recipientName: 'Priya Shah', status: 'SENT' });
    expect([(await dailyCapStatus()).used, await sentToday()]).toEqual([0, 1]);
  });
});

describe('the shared search', () => {
  const card = (id: string, title: string) => `<li><div data-entity-urn="urn:li:jobPosting:${id}"><h3 class="base-search-card__title">${title}</h3><h4 class="base-search-card__subtitle">Co ${id}</h4><span class="job-search-card__location">India</span><time>2 hours ago</time></div></li>`;
  const host = (linkedin: () => { status: number; text: string }) => ({ fetchText: async (url: string) => {
    const r = url.includes('linkedin') ? linkedin() : { status: 500, text: '' };
    return { ok: r.status === 200, url, ...r };
  }, scrapeTab: async () => ({ host: '', jobs: [] }) });
  beforeEach(async () => {
    vi.stubGlobal('fetch', async () => new Response('', { status: 500 }));
    await patchSettings({ chosenRoles: ['AI Intern'], targetRoles: ['ai'], search: { jobType: 'internship', workModes: ['remote'], scope: 'india', experience: 'fresher', city: '', radiusKm: 25, postedWithinDays: 7 } });
  });
  it('records what it did, and a second one cannot start on top of it', async () => {
    let page = 0;
    const h = host(() => ({ status: 200, text: page++ ? '' : card('4400000001', 'AI Intern') }));
    const [a, b] = await Promise.all([runSearch(h), runSearch(h)]);
    expect([a, b].filter((r) => r === null)).toHaveLength(1);
    expect(await db.searchRun.get('current')).toMatchObject({ phase: 'done', found: 1, added: 1 });
    expect(isSearching(await db.searchRun.get('current'))).toBe(false);
  }, 60_000);
  it('says so when no site could be reached, instead of "nothing found"', async () => {
    const down = { fetchText: async (url: string) => ({ ok: false, status: 429, url, text: '' }), scrapeTab: async () => Promise.reject(new Error('offline')) };
    await expect(runSearch(down)).rejects.toThrow(/No job site answered/);
    expect(await db.searchRun.get('current')).toMatchObject({ phase: 'done', error: expect.stringMatching(/No job site answered/) });
  }, 60_000);
  it('counts a search whose page was closed as over', () => {
    expect(isSearching({ id: 'current', startedAt: 0, updatedAt: 0, phase: 'searching', sitesDone: 1, sitesTotal: 9, found: 0, added: 0, flagged: 0, started: 0 }, 60_000)).toBe(false);
  });
  it('keeps earlier LinkedIn matches when LinkedIn fails, until the search changes', async () => {
    const now = Date.now();
    await runDiscover({ host: host(() => ({ status: 404, text: '' })) }); // records the search
    await db.discovered.put(opening('Kept Co', 'AI Intern', { id: 'linkedin:1', postedAt: now - 86_400_000 }));
    await db.discovered.put(opening('Old Co', 'AI Intern', { id: 'linkedin:2', postedAt: now - 9 * 86_400_000 }));
    await runDiscover({ host: host(() => ({ status: 404, text: '' })) });
    expect((await db.discovered.toArray()).map((j) => j.company)).toEqual(['Kept Co']);
    await patchSettings({ search: { ...(await getSettings()).search!, postedWithinDays: 3 } });
    await runDiscover({ host: host(() => ({ status: 404, text: '' })) });
    expect(await db.discovered.count()).toBe(0);
  }, 60_000);
});
