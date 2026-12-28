// The Autopilot queue: jobs the user handed over, one row each, with a readable log of every step.
import { db, type AutopilotJob, type OpenAsk } from '../../db';
import { getSettings, patchSettings } from '../../db/settings';

/** Same id scheme as the side panel's jobIdFor, so Autopilot and Analyze share one job record. */
export function jobIdOf(url: string): string {
  try {
    const u = new URL(url);
    const liJob = u.searchParams.get('currentJobId') || u.pathname.match(/\/jobs\/view\/(\d+)/)?.[1];
    if (u.hostname.endsWith('linkedin.com') && liJob) return `linkedin:${liJob}`;
    return `${u.hostname}${u.pathname}`.replace(/\/(apply|application)\/?$/, '').replace(/\/$/, '');
  } catch {
    return url;
  }
}

/** What Automation may do until the user changes it in Settings. */
export const AUTOMATION_DEFAULTS = { enabled: false, sendEmails: true, autoSubmit: false, peoplePerCompany: 2, linkedinNotes: true, autoApply: false, minScore: 60, watch: true };

export async function enqueue(jobs: { url: string; title: string; company: string }[], { force = false, auto = false, solo = false } = {}): Promise<number> {
  const now = Date.now();
  let added = 0;
  for (const j of jobs) {
    const id = jobIdOf(j.url);
    const existing = await db.autopilot.get(id);
    if (existing && (existing.status === 'working' || existing.status === 'queued') && !auto) {
      // The user asked for one that was only waiting its turn: it goes next.
      if (existing.status === 'queued' && (existing.auto || (solo && !existing.solo))) {
        await setJob(id, { auto: undefined, solo: solo || undefined });
        added++;
      }
      continue;
    }
    if (existing && (existing.status === 'working' || existing.status === 'queued' || (existing.status === 'done' && !force))) continue;
    await db.autopilot.put({
      id,
      url: j.url,
      title: j.title,
      company: j.company,
      status: 'queued',
      steps: [{ at: now, text: 'Handed to Hirivo.', tone: 'neutral' }],
      emailed: existing?.emailed || [],
      applied: existing?.applied,
      force,
      auto: auto || undefined,
      solo: solo || undefined,
      // The form Hirivo left open for this job, so trying again doesn't open a second one.
      watchTab: existing?.tabId,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    });
    added++;
  }
  return added;
}

/** What the row says while a filled form waits for the user's yes. */
export const READY = 'Ready to submit';
type Left = { label: string; kind?: string; options?: string[]; once?: boolean; field?: OpenAsk['field'] };
/** The questions left on a form that one answer settles for every form. */
export const asksOf = (left: Left[]): OpenAsk[] => left.filter((l) => l.once).map((l) => ({ label: l.label, kind: l.kind || 'text', options: l.options || [], ...(l.field ? { field: l.field } : {}) }));

export async function logStep(id: string, text: string, tone: AutopilotJob['steps'][number]['tone'] = 'neutral', patch: Partial<AutopilotJob> = {}) {
  const row = await db.autopilot.get(id);
  if (!row) return;
  await db.autopilot.put({ ...row, ...patch, steps: [...row.steps, { at: Date.now(), text, tone }].slice(-40), updatedAt: Date.now() });
}

export async function setJob(id: string, patch: Partial<AutopilotJob>) {
  await db.autopilot.update(id, { ...patch, updatedAt: Date.now() });
}

/** After a browser restart, jobs left half-done go back in the queue. */
export async function requeueStale(now = Date.now()) {
  const stale = await db.autopilot.where('status').equals('working').filter((j) => now - j.updatedAt > 15 * 60_000).toArray();
  for (const j of stale) await setJob(j.id, { status: 'queued', stage: undefined });
}

/** Applications that may stand open waiting for the user before Hirivo stops opening more by itself. */
export const MAX_READY = 8;

/** The next job to work on: the ones the user handed over before the ones Hirivo took by itself. While paused, only jobs the user asked for since. */
export async function nextQueued() {
  const on = Boolean((await getSettings()).autopilot?.enabled);
  // Filled forms stay open until the user says yes or no. With enough of them waiting, only what the user asks for goes on.
  const full = (await db.autopilot.where('status').equals('needs-you').filter((j) => Boolean(j.ready && j.tabId !== undefined)).count()) >= MAX_READY;
  const waiting = (await db.autopilot.where('status').equals('queued').toArray()).filter((j) => (on || j.solo) && !(full && j.auto));
  return waiting.sort((a, b) => Number(Boolean(a.auto)) - Number(Boolean(b.auto)) || a.createdAt - b.createdAt)[0];
}

/** May Hirivo still act on this job? Asked before every email and every Submit, so Pause means now. */
export async function mayAct(id: string): Promise<boolean> {
  const job = await db.autopilot.get(id);
  if (job?.declined) return false;
  return Boolean((await getSettings()).autopilot?.enabled || job?.solo);
}

/** Pause: nothing more is sent or submitted, for any job. Unfinished ones wait in the queue. */
export async function pauseAll(): Promise<void> {
  const settings = await getSettings();
  await patchSettings({ autopilot: { ...AUTOMATION_DEFAULTS, ...settings.autopilot, enabled: false } });
  await db.autopilot.filter((j) => Boolean(j.solo || j.startsAt)).modify({ solo: undefined, startsAt: undefined });
}
