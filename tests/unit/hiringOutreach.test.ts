// Outreach goes to founders and hiring people only, and is written from the job description and
// the role the user wants.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const llm = vi.hoisted(() => ({ calls: [] as { system: string; user: string }[], reply: '' }));
vi.mock('../../src/llm/router', () => ({
  routeLLMRequest: vi.fn(async (req: any) => {
    llm.calls.push({ system: req.messages[0].content, user: req.messages[1].content });
    return { content: llm.reply };
  }),
}));

import type { ResumeFact, UserSettings } from '../../src/db';
import { buildLadder, type LadderContact } from '../../src/services/contactLadder';
import { postingContacts } from '../../src/services/contacts/posting';
import { audienceOf, isHiringPerson, pickRecipients, writeDrafts } from '../../src/services/multiOutreach';
import { checkGrounding, jobExcerpt } from '../../src/services/proofWriter';
import { wantedFor, wantedRole } from '../../src/services/wanted';

const at = (role: string, over: Partial<LadderContact> = {}) => ({ tier: 3 as const, role, ...over });

describe('who counts as hiring', () => {
  it.each([
    ['Founder', true],
    ['Co-Founder & CTO', true],
    ['CEO', true],
    ['Managing Director', true],
    ['Talent Acquisition Specialist', true],
    ['HR Executive', true],
    ['Engineering Manager', true],
    ['CTO', true],
    ['Software Engineer', false],
    ['Founding Engineer', false],
    ['Office Manager', false],
    ['VP Marketing', false],
    ["Founder's Office Associate", false],
    ['Founder’s Office', false],
    ['Executive Assistant to the CEO', false],
    ['Product Owner', false],
    ['', false],
  ])('%s → %s', (role, expected) => expect(isHiringPerson(at(role), 'Backend Engineer')).toBe(expected));

  it('judges the manager by the job’s own field', () => {
    expect(isHiringPerson(at('Head of Marketing'), 'Growth Marketing Intern')).toBe(true);
    expect(isHiringPerson(at('Head of Marketing'), 'Backend Engineer')).toBe(false);
    expect(isHiringPerson(at('CTO'), 'Data Scientist')).toBe(true);
  });
  it('includes people the user knows only when they hire', () => {
    expect(isHiringPerson(at('Co-founder', { tier: 1 }), 'Backend Engineer')).toBe(true);
    expect(isHiringPerson(at('Software Engineer', { tier: 1 }), 'Backend Engineer')).toBe(false);
  });
});

describe('contacts given in the posting', () => {
  it('reads a named person and a hiring inbox on the company’s domain', () => {
    expect(postingContacts('Interested? Write to priya.sharma@acme.in or jobs@careers.acme.in.', 'acme.in')).toEqual({
      people: [{ name: 'Priya Sharma', email: 'priya.sharma@acme.in' }],
      inbox: 'jobs@careers.acme.in',
    });
    expect(postingContacts('Email Asha, our founder: asha@acme.in', 'acme.in').people).toEqual([{ name: 'Asha', email: 'asha@acme.in' }]);
  });
  it('never guesses a name it can’t see', () => {
    expect(postingContacts('Send your resume to pks@acme.in', 'acme.in')).toEqual({ people: [], inbox: 'pks@acme.in' });
  });
  it('ignores other domains, and accommodation, privacy and fraud addresses', () => {
    const text = 'If you need an accommodation, contact jane.doe@acme.in.\nPrivacy questions: privacy@acme.in\nReport fake recruiters to mark.lee@acme.in\nOr mail hr.acme@gmail.com or bob.ray@agency.com';
    expect(postingContacts(text, 'acme.in')).toEqual({ people: [] });
    expect(postingContacts('Write to priya.sharma@acme.in', undefined)).toEqual({ people: [] });
  });
  it('puts that person first, and keeps what the team page says about them', () => {
    const lookup = { domain: 'acme.in', people: [{ name: 'Priya Sharma', role: 'Co-founder', page: '/team' }], inboxes: ['info@acme.in'], githubMembers: [], pagesChecked: [], checkedAt: 0 };
    const ladder = buildLadder({ jobTitle: 'Backend Engineer', company: 'Acme', domain: 'acme.in', connections: [], lookup, posting: { people: [{ name: 'Priya Sharma', email: 'priya.sharma@acme.in' }, { name: 'Ravi Rao', email: 'ravi.rao@acme.in' }] } });
    expect(ladder.filter((c) => c.name === 'Priya Sharma')).toHaveLength(1);
    expect(ladder[0]).toMatchObject({ name: 'Priya Sharma', role: 'Co-founder', emailStatus: 'in-posting' });
    expect(audienceOf(ladder[0])).toBe('founder');
    expect(pickRecipients(ladder, 'Backend Engineer').map((r) => [r.name, r.audience])).toEqual([['Ravi Rao', 'posting'], ['Priya Sharma', 'founder']]);
  });
});

const settings = {
  id: 'config',
  userFullName: 'Aarav Mehta',
  chosenRoles: ['Data Analyst', 'Backend Engineer'],
  targetRoles: ['golang', 'backend'],
  earliestStart: 'January 2027',
  availableMonths: 6,
  expectedStipend: '40000',
  search: { jobType: 'both', workModes: ['onsite', 'remote'], experience: 'fresher', city: 'Bengaluru', scope: 'radius', radiusKm: 25, postedWithinDays: 7 },
} as unknown as UserSettings;

describe('what the user wants, said only where it fits the job', () => {
  it('names the matching role, place and dates', () => {
    expect(wantedFor(settings, { title: 'Backend Engineering Intern', location: 'Bangalore, India' })).toBe('a Backend Engineer internship; in Bengaluru; can start: January 2027; available for 6 months');
    expect(wantedFor(settings, { title: 'Senior Back-end Developer', location: 'Remote' })).toBe('a Backend Engineer role; working remotely; can start: January 2027');
  });
  it('says nothing for a job the user wasn’t looking for, and never mentions pay', () => {
    expect(wantedFor(settings, { title: 'Brand Designer', location: 'Bengaluru' })).toBeUndefined();
    expect(wantedFor(settings, { title: 'Backend Engineer', location: 'Pune' })).not.toMatch(/40000|Bengaluru/);
  });
  it('uses search keywords when no role was chosen', () => expect(wantedRole({ targetRoles: ['react', 'full stack'] }, 'Fullstack Engineer')).toBe('full stack'));
});

describe('the part of the posting the writer reads', () => {
  it('starts at the work and drops legal text', () => {
    const work = 'Build the ledger that settles merchant payouts.\n'.repeat(12);
    const out = jobExcerpt(`Acme was founded in 2015.\nWhat you'll do\n${work}We are an equal opportunity employer.`);
    expect(out).toMatch(/^What you'll do/);
    expect(out).not.toMatch(/equal opportunity|founded/);
    expect(jobExcerpt('x'.repeat(9000)).length).toBe(2500);
    expect(jobExcerpt(undefined)).toBe('');
  });
});

const facts: ResumeFact[] = [{ id: 'FACT-01', category: 'METRIC', claim: 'Built a Go service that reconciles 2 million card transactions a day.', sourceSnippet: '', verified: true }];
const job = { id: 'j', url: 'https://x', title: 'Backend Engineering Intern', company: 'Acme', location: 'Bengaluru', description: 'Responsibilities: build the ledger that settles merchant payouts in Go.', analyzedAt: 0 };
const recipient = { id: 'a', name: 'Asha Rao', role: 'Co-founder', email: 'asha@acme.in', audience: 'founder' as const, contactType: 'COLD_HIRING_MGR' as const };

describe('the message itself', () => {
  beforeEach(() => void (llm.calls.length = 0));

  it('gives the writer the job description, the role wanted and the founder angle, with no fit check needed', async () => {
    llm.reply = JSON.stringify({
      emailSubject: 'Ledger work at Acme',
      emailBody: "Hi Asha,\n\nI'm looking for a backend internship in Bengaluru and can start in January 2027 for 6 months. The role is to build the ledger that settles merchant payouts.\n\nI built a Go service that reconciles 2 million card transactions a day [FACT-01].\n\nCould we talk for 15 minutes this week?\n\nBest,\nAarav Mehta",
      linkedInNote: '',
    });
    const [d] = await writeDrafts({ job, recipients: [recipient], facts, settings });
    expect(llm.calls).toHaveLength(1); // nothing flagged, so no repair round
    expect(llm.calls[0].user).toContain('settles merchant payouts in Go');
    expect(llm.calls[0].user).toContain('WHAT THE SENDER IS LOOKING FOR: a Backend Engineer internship; in Bengaluru');
    expect(llm.calls[0].user).toMatch(/They run the company, are hiring for this role/);
    expect(d).toMatchObject({ unverified: 0, removed: [] });
    expect(d.body).toMatch(/January 2027 for 6 months/);
  });

  it('still cuts invented claims, and the user’s dates can’t vouch for one', async () => {
    llm.reply = JSON.stringify({ emailSubject: 's', emailBody: 'Hi Asha,\n\nI led a team of 6 engineers. I built a Go service that reconciles 2 million card transactions a day [FACT-01].\n\nBest,\nAarav Mehta', linkedInNote: '' });
    const [d] = await writeDrafts({ job, recipients: [recipient], facts, settings });
    expect(d.removed.join()).toMatch(/team of 6/);
    expect(d.body).not.toMatch(/team of 6/);
    const wanted = 'available for 6 months';
    expect(checkGrounding('I built 6 Go services [FACT-01].', facts, { wanted }).unverifiedClaimsCount).toBe(1);
  });
});
