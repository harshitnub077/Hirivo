// "Message and apply to new matches automatically": after each saved search, the best new jobs go to Autopilot
// by themselves, within the user's limits. Nothing is handed over unless the user turned this on.
import { db, type AutopilotJob, type DiscoveredJob, type UserSettings } from '../../db';
import { kindOf } from '../discover/roles';
import { finishesAlone } from './hosts';
import { enqueue, jobIdOf } from './queue';

export const AUTO_DEFAULTS = { minScore: 60, perCompanyPerWeek: 2 };
/** The most companies a day, whatever the setting: one every few minutes for a working day. */
export const MAX_PER_DAY = 100;
const WEEK = 7 * 86_400_000;
const startOfDay = (now: number) => new Date(new Date(now).setHours(0, 0, 0, 0)).getTime();

/**
 * Which new matches to hand over: real jobs (not "company is hiring" rows) at or above the minimum
 * score, the ones Hirivo can finish without the user first, then LinkedIn's, then best first, never one already handed over or applied to, at most two roles per company a
 * week, never one screened as a likely fake or doubtful, and within the daily limit (at most 100).
 */
export function pickAutoMatches(rows: DiscoveredJob[], queue: AutopilotJob[], settings: Pick<UserSettings, 'autopilot'>, now = Date.now()): DiscoveredJob[] {
  const ap = settings.autopilot;
  if (!ap?.enabled || !ap.autoApply) return [];
  const minScore = ap.minScore ?? AUTO_DEFAULTS.minScore;
  const queued = new Set(queue.map((q) => q.id));
  const today = queue.filter((q) => q.auto && q.createdAt >= startOfDay(now)).length;
  const room = Math.max(0, Math.min(ap.dailyLimit || MAX_PER_DAY, MAX_PER_DAY) - today);
  const perCompany = new Map<string, number>();
  for (const q of queue) if (now - q.createdAt < WEEK) perCompany.set(q.company.toLowerCase(), (perCompany.get(q.company.toLowerCase()) || 0) + 1);

  const picked: DiscoveredJob[] = [];
  const alone = (j: DiscoveredJob) => Number(finishesAlone(j.url) || finishesAlone(j.posting?.applyUrl || ''));
  for (const j of [...rows].sort((a, b) => alone(b) - alone(a) || Number(b.source === 'linkedin') - Number(a.source === 'linkedin') || b.score - a.score)) {
    if (picked.length >= room) break;
    if ((j.kind || 'job') !== 'job' || j.status !== 'new' || j.score < minScore || queued.has(jobIdOf(j.url))) continue;
    if (ap.jobKind && kindOf(j) !== ap.jobKind) continue;
    if (j.scamLevel === 'risk' || j.scamLevel === 'caution') continue; // shown in Matches with the reason; the user decides
    if (j.openTo === 'limited') continue; // only for people in other countries
    if (j.source === 'internshala' && !j.record) continue; // the company's record hasn't been checked yet
    if (j.source === 'posts' && (!j.company || j.posting?.shared || !(j.posting?.poster?.profileUrl || j.posting?.poster?.email))) continue; // nobody hiring to write to
    if (j.source === 'web' && !finishesAlone(j.url)) continue; // named in a post by someone unknown: the user looks first
    const c = j.company.toLowerCase();
    if ((perCompany.get(c) || 0) >= AUTO_DEFAULTS.perCompanyPerWeek) continue;
    perCompany.set(c, (perCompany.get(c) || 0) + 1);
    picked.push(j);
  }
  return picked;
}

/** Hands new matches to Autopilot; `since` limits it to jobs first seen in this search. */
export async function autoEnqueueNewMatches(settings: Pick<UserSettings, 'autopilot'>, { since = 0, now = Date.now() } = {}): Promise<DiscoveredJob[]> {
  const rows = (await db.discovered.where('status').equals('new').toArray()).filter((j) => j.firstSeenAt >= since);
  const picked = pickAutoMatches(rows, await db.autopilot.toArray(), settings, now);
  if (picked.length) await enqueue(picked.map((j) => ({ url: j.url, title: j.title, company: j.company })), { auto: true });
  return picked;
}
