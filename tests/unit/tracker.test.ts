import { describe, expect, it } from 'vitest';
import type { AutopilotJob, DiscoveredJob, LinkedInTask, OutreachRecord } from '../../src/db';
import { buildTracker } from '../../src/services/tracker';

const DAY = 86_400_000;
const NOW = new Date(2026, 11, 26, 15).getTime();
const auto = (id: string, over: Partial<AutopilotJob> = {}): AutopilotJob => ({ id, url: `https://www.linkedin.com/jobs/view/${id.split(':')[1]}/`, title: 'AI Intern', company: 'Acme', status: 'done', steps: [], emailed: [], createdAt: NOW, updatedAt: NOW, ...over });
const msg = (jobId: string, over: Partial<OutreachRecord> = {}): OutreachRecord => ({ id: `${jobId}-${over.recipientName || 'Asha'}`, jobId, companyName: 'Acme', jobTitle: 'AI Intern', recipientName: 'Asha', recipientEmail: 'asha@acme.in', contactType: 'COLD_HIRING_MGR', channel: 'email', emailSubject: '', emailBody: '', linkedInNote: '', factsCited: [], status: 'SENT', createdAt: NOW, followup1Date: NOW + 4 * DAY, followup2Date: NOW + 9 * DAY, followupsDone: 0, ...over });
const note = (jobId: string): LinkedInTask => ({ id: `${jobId}|p`, jobId, company: 'Acme', jobTitle: 'AI Intern', name: 'Asha', profileUrl: 'https://www.linkedin.com/in/asha', note: 'Hi', audience: 'founder', status: 'todo', createdAt: NOW });
const found = (id: string, over: Partial<DiscoveredJob> = {}): DiscoveredJob => ({ id: `linkedin:${id}`, source: 'linkedin', sourceLabel: 'LinkedIn', title: 'AI Intern', company: 'Acme', location: '', remote: true, url: `https://www.linkedin.com/jobs/view/${id}/`, tags: [], score: 80, matchReasons: [], status: 'applied', firstSeenAt: NOW, appliedAt: NOW, ...over });
const build = (x: Partial<Parameters<typeof buildTracker>[0]>) => buildTracker({ autopilot: [], outreach: [], notes: [], discovered: [], ...x }, NOW);

describe('one row per job', () => {
  it('joins the queue, messages, notes and application of the same job', () => {
    const rows = build({ autopilot: [auto('linkedin:44', { applied: true })], outreach: [msg('linkedin:44'), msg('linkedin:44', { recipientName: 'Ravi' })], notes: [note('linkedin:44')], discovered: [found('44')] });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ stage: 'applied', summary: 'Wrote to 2 people · Applied', applied: true });
    expect(rows[0].need).toBeUndefined(); // a spare LinkedIn note isn't a chore
    expect(rows[0].notes).toHaveLength(1);
  });
  it('asks for the one thing only the user can do', () => {
    const one = (x: Parameters<typeof build>[0]) => build(x)[0];
    expect(one({ autopilot: [auto('a:1', { status: 'needs-you', needs: 'Tick the consent box' })] })).toMatchObject({ stage: 'needs-you', need: { kind: 'form', text: 'Tick the consent box' } });
    expect(one({ autopilot: [auto('a:1', { status: 'needs-you', needs: 'Send the LinkedIn note' })], notes: [note('a:1')] }).need?.kind).toBe('note');
    expect(one({ outreach: [msg('a:1', { createdAt: NOW - 5 * DAY, followup1Date: NOW - DAY })] })).toMatchObject({ stage: 'needs-you', need: { kind: 'followup', text: 'Follow up with Asha' } });
    expect(one({ discovered: [found('44', { status: 'applying', appliedAt: undefined })] }).need?.kind).toBe('submit');
  });
  it('puts a reply above everything else', () => {
    const [r] = build({ autopilot: [auto('a:1', { status: 'needs-you', needs: 'Press Submit' })], outreach: [msg('a:1', { status: 'REPLIED' })] });
    expect(r).toMatchObject({ stage: 'replied', summary: 'Asha replied' });
    expect(r.need).toBeUndefined();
  });
  it('says what is happening now, and why a job was skipped', () => {
    expect(build({ autopilot: [auto('a:1', { status: 'working', stage: 'Emailing Asha' })] })[0]).toMatchObject({ stage: 'working', summary: 'Emailing Asha…' });
    expect(build({ autopilot: [auto('a:1', { status: 'skipped', steps: [{ at: NOW, text: 'Skipped to protect you: asks for a fee', tone: 'risk' }] })] })[0]).toMatchObject({ stage: 'closed', summary: 'Skipped to protect you: asks for a fee' });
  });
  it('leaves saved and new matches out', () => expect(build({ discovered: [found('1', { status: 'new' }), found('2', { status: 'saved' })] })).toEqual([]));
});
