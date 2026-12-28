// One row per job for the Tracker and Home: what Hirivo did, who was written to, and the one thing
// (if any) only the user can do next. Built from the four tables that record work: the automation
// queue, messages, LinkedIn notes and applications. Pure, so it can be tested without a browser.
import type { AutopilotJob, DiscoveredJob, LinkedInTask, OutreachRecord } from '../db';
import { jobIdOf } from './autopilot/queue';
import { dueFollowupStage } from './outreach';

export type Stage = 'needs-you' | 'working' | 'replied' | 'applied' | 'contacted' | 'closed';

export type Need =
  | { kind: 'form'; text: string } // a form is open and waiting for the user
  | { kind: 'followup'; text: string; message: OutreachRecord }
  | { kind: 'note'; text: string } // the LinkedIn note is the only way to reach this company
  | { kind: 'submit'; text: string }; // opened by hand, not marked as sent

export interface TrackerRow {
  key: string;
  company: string;
  title: string;
  url?: string;
  stage: Stage;
  need?: Need;
  summary: string;
  at: number; // last thing that happened
  applied: boolean;
  messages: OutreachRecord[];
  notes: LinkedInTask[]; // still to send
  auto?: AutopilotJob;
  opened?: DiscoveredJob;
}

export interface TrackerInput {
  autopilot: AutopilotJob[];
  outreach: OutreachRecord[];
  notes: LinkedInTask[];
  discovered: DiscoveredJob[];
}

const people = (n: number) => `${n} ${n === 1 ? 'person' : 'people'}`;

export function buildTracker({ autopilot, outreach, notes, discovered }: TrackerInput, now = Date.now()): TrackerRow[] {
  const rows = new Map<string, TrackerRow>();
  const row = (key: string, company: string, title: string, at: number): TrackerRow => {
    let r = rows.get(key);
    if (!r) rows.set(key, (r = { key, company, title, stage: 'closed', summary: '', at, applied: false, messages: [], notes: [] }));
    r.at = Math.max(r.at, at);
    return r;
  };

  for (const a of autopilot) Object.assign(row(a.id, a.company, a.title, a.updatedAt), { auto: a, url: a.url, applied: Boolean(a.applied) });
  for (const o of outreach) row(o.jobId, o.companyName, o.jobTitle, Math.max(o.createdAt, o.repliedAt || 0)).messages.push(o);
  for (const n of notes) if (n.status === 'todo') row(n.jobId, n.company, n.jobTitle, n.createdAt).notes.push(n);
  for (const d of discovered) {
    if (d.status !== 'applying' && d.status !== 'applied') continue;
    const r = row(jobIdOf(d.url), d.company, d.title, d.appliedAt || d.firstSeenAt);
    r.opened = d;
    r.url ||= d.url;
    if (d.status === 'applied') r.applied = true;
  }

  for (const r of rows.values()) {
    const due = r.messages.find((m) => dueFollowupStage(m, now) > 0);
    const replied = r.messages.find((m) => m.status === 'REPLIED');
    const live = r.messages.filter((m) => m.status !== 'CLOSED');
    const busy = r.auto?.status === 'working' || r.auto?.status === 'queued';

    // A reply matters more than any chore left on the same job.
    if (replied) r.stage = 'replied';
    else if (busy) r.stage = 'working';
    else {
      if (r.auto?.status === 'needs-you' && !r.applied) r.need = r.auto.needs === 'Send the LinkedIn note' ? { kind: 'note', text: 'Send the LinkedIn note' } : { kind: 'form', text: r.auto.needs || 'Finish the form' };
      else if (due) r.need = { kind: 'followup', text: `Follow up with ${due.recipientName}`, message: due };
      else if (r.opened?.status === 'applying' && !r.applied) r.need = { kind: 'submit', text: 'Did you submit it?' };
      else if (r.notes.length && !live.length && !r.applied && !r.auto) r.need = { kind: 'note', text: 'Send the LinkedIn note' };
      r.stage = r.need ? 'needs-you' : r.applied ? 'applied' : live.length ? 'contacted' : 'closed';
    }

    const did = [live.length ? `Wrote to ${people(live.length)}` : '', r.applied ? 'Applied' : ''].filter(Boolean).join(' · ');
    r.summary = replied
      ? `${replied.recipientName} replied`
      : busy
        ? r.auto!.status === 'queued' ? 'Waiting its turn' : `${r.auto!.stage || 'Working'}…`
        : did || r.auto?.steps.at(-1)?.text || (r.messages.length ? 'Closed' : r.notes.length ? 'LinkedIn note ready' : '');
  }
  // Among those that wait for the user: a nearly finished form first, applying somewhere from scratch last.
  const rank = (r: TrackerRow) => (r.stage !== 'needs-you' ? 0 : r.auto?.ready ? -2 : /^Apply (?:on|at)\b/.test(r.need?.text || '') ? 1 : -1);
  return [...rows.values()].sort((a, b) => (a.stage === 'needs-you' && b.stage === 'needs-you' ? rank(a) - rank(b) : 0) || b.at - a.at);
}
