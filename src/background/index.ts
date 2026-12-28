// Background service worker (MV3). It holds no state between wake-ups: everything lives in IndexedDB.
import { type AutopilotJob, db } from '../db';
import { getSettings } from '../db/settings';
import { buildFillProfile, sourceForUrl, fillJobContext, jobForPage } from '../services/formAutofill';
import { answerFormQuestions, coverLetterFile } from '../services/formAnswers';
import { rememberAnswers, resumeAnswered, savedAnswers } from '../services/answerMemory';
import { asksOf, READY, jobIdOf, logStep, mayAct, nextQueued, pauseAll } from '../services/autopilot/queue';
import { canApplyAt, portalOf } from '../services/autopilot/hosts';
import { matchesTargets, refreshAll } from '../services/watchlist';
import { dueFollowupStage } from '../services/outreach';
import { buildDaily5, localDayKey, nextDailyAt } from '../services/daily5';
import { createDraft, draftFollowupInThread, GmailNeedsReconnect, gmailConnected, pollGmailReplies, sendDraft } from '../services/gmail';
import { followupText, markFollowupSent } from '../services/outreach';
import { resumeAttachment } from '../services/multiOutreach';
import { extractJobFromPage } from '../content/extractJob';
import { extractJobListFromPage } from '../content/extractJobList';
import type { ApplyReport } from '../services/autopilot/run';

const RADAR_ALARM = 'radar-poll';
const FOLLOWUP_ALARM = 'followup-check';
const DISCOVER_ALARM = 'discover-run';
const DAILY_ALARM = 'daily-5';
const AUTOPILOT_ALARM = 'autopilot';
const LINKEDIN_RETRY_ALARM = 'linkedin-retry';

async function ensureAlarms() {
  if (!(await chrome.alarms.get(RADAR_ALARM))) chrome.alarms.create(RADAR_ALARM, { periodInMinutes: 360, delayInMinutes: 1 });
  if (!(await chrome.alarms.get(FOLLOWUP_ALARM))) chrome.alarms.create(FOLLOWUP_ALARM, { periodInMinutes: 180, delayInMinutes: 1 });
  // Saved search: every 2 hours, so new postings are seen while they're fresh.
  if ((await chrome.alarms.get(DISCOVER_ALARM))?.periodInMinutes !== 120) chrome.alarms.create(DISCOVER_ALARM, { periodInMinutes: 120, delayInMinutes: 3 });
  if (!(await chrome.alarms.get(DAILY_ALARM))) chrome.alarms.create(DAILY_ALARM, { when: nextDailyAt(), periodInMinutes: 1440 });
  if (!(await chrome.alarms.get(AUTOPILOT_ALARM))) chrome.alarms.create(AUTOPILOT_ALARM, { periodInMinutes: 5, delayInMinutes: 1 });
}

chrome.runtime.onInstalled.addListener(async () => {
  await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  // The old "check-replies" alarm did nothing; remove it for anyone upgrading.
  await chrome.alarms.clear('check-replies-alarm');
  await ensureAlarms();
});

chrome.runtime.onStartup.addListener(async () => {
  await ensureAlarms();
  await db.autopilot.filter((j) => j.tabId !== undefined || j.watchTab !== undefined).modify({ tabId: undefined, watchTab: undefined }); // tab numbers start over
  // Automation picks up where it left off, and looks for what was posted while Chrome was closed.
  const settings = await getSettings();
  if (!settings.autopilot?.enabled) return;
  await startAutopilot();
  const last = await db.searchRun.get('current');
  if (Date.now() - (last?.finishedAt ?? 0) > 2 * 3_600_000) await discoverInBackground();
});

const JOBS: Record<string, () => Promise<void>> = {
  [RADAR_ALARM]: pollWatchlist,
  [FOLLOWUP_ALARM]: checkFollowups,
  [DISCOVER_ALARM]: discoverInBackground,
  [DAILY_ALARM]: morningShortlist,
  [AUTOPILOT_ALARM]: () => startAutopilot(),
  [LINKEDIN_RETRY_ALARM]: () => startSearch('alert', 'linkedin'),
};

chrome.alarms.onAlarm.addListener(async (alarm) => {
  // A failing feed or a network blip must not stop the badge, or the next alarm, from running.
  try {
    await JOBS[alarm.name]?.();
  } catch (err) {
    console.warn(`Hirivo: ${alarm.name} failed`, err);
  }
  await updateBadge().catch(() => undefined);
});

async function pollWatchlist() {
  const settings = await getSettings();
  const fresh = await refreshAll();
  const relevant = fresh.filter(({ role }) => matchesTargets(role.title, settings.targetRoles));
  if (!settings.earlyBirdAlerts || relevant.length === 0) return;

  const first = relevant[0];
  chrome.notifications.create(`radar:${Date.now()}`, {
    type: 'basic',
    iconUrl: 'icons/icon128.png',
    title: relevant.length === 1 ? `New role at ${first.company.name}` : `${relevant.length} new roles on your watchlist`,
    message:
      relevant.length === 1
        ? `${first.role.title}${first.role.location ? ` · ${first.role.location}` : ''}. Applying early helps.`
        : relevant
            .slice(0, 3)
            .map(({ company, role }) => `${company.name}: ${role.title}`)
            .join('\n'),
    priority: 1,
  });
}

/** 8:00 local: refresh the feed if it's stale, then pick today's five (when the search finishes). */
async function morningShortlist() {
  const settings = await getSettings();
  const lastRun = Math.max(0, ...(await db.sourceFetches.toArray()).map((f) => f.fetchedAt));
  if (settings.targetRoles?.length && Date.now() - lastRun > 6 * 3_600_000) return startSearch('daily');
  await sendDaily5();
}

async function sendDaily5() {
  const settings = await getSettings();
  const { picks } = await buildDaily5();
  if (!settings.earlyBirdAlerts || picks.length === 0) return;
  chrome.notifications.create(`daily5:${localDayKey()}`, {
    type: 'basic',
    iconUrl: 'icons/icon128.png',
    title: picks.length === 5 ? 'Your 5 for today' : `Your ${picks.length} for today`,
    message: picks
      .slice(0, 3)
      .map((p) => `${p.company}: ${p.title}`)
      .join('\n'),
    priority: 1,
  });
}

async function discoverInBackground() {
  const settings = await getSettings();
  if (!settings.targetRoles?.length && !settings.chosenRoles?.length) return;
  await startSearch('alert');
}

/** Searches run in the offscreen document: the job sites need an HTML parser the worker lacks. */
async function startSearch(reason: 'alert' | 'daily' | 'user', only?: 'linkedin') {
  await ensureOffscreen();
  chrome.runtime.sendMessage({ target: 'offscreen', action: 'SEARCH_RUN', reason, only }).catch(() => undefined);
}

async function searchDone(reason: 'alert' | 'daily' | 'user', newTopMatches: { title: string; company: string }[], handedOver: { title: string; company: string }[] = []) {
  if (handedOver.length) {
    chrome.notifications.create(`autoapply:${Date.now()}`, {
      type: 'basic',
      iconUrl: 'icons/icon128.png',
      title: `Hirivo is working on ${handedOver.length} new ${handedOver.length === 1 ? 'match' : 'matches'}`,
      message: handedOver.slice(0, 3).map((j) => `${j.company}: ${j.title}`).join('\n') + (handedOver.length > 3 ? `\nand ${handedOver.length - 3} more. See Tracker.` : ''),
      priority: 1,
    });
  }
  if (reason === 'daily') return sendDaily5();
  if (reason === 'user') return; // they asked for it and can see the result
  const settings = await getSettings();
  if (!settings.earlyBirdAlerts || newTopMatches.length === 0) return;
  const top = newTopMatches[0];
  chrome.notifications.create(`discover:${Date.now()}`, {
    type: 'basic',
    iconUrl: 'icons/icon128.png',
    title: newTopMatches.length === 1 ? `Strong match: ${top.title}` : `${newTopMatches.length} strong new matches`,
    message: newTopMatches
      .slice(0, 3)
      .map((j) => `${j.company}: ${j.title}`)
      .join('\n'),
    priority: 1,
  });
}

/** A week after applying with no outreach logged, suggest messaging someone on the team. Once per job. */
async function nudgeAfterApplying() {
  const week = 7 * 86_400_000;
  const applied = await db.discovered.where('status').equals('applied').toArray();
  const contacted = new Set((await db.outreach.toArray()).map((r) => r.companyName.toLowerCase()));
  const due = applied.filter((j) => j.appliedAt && Date.now() - j.appliedAt >= week && !j.nudgedAt && !contacted.has(j.company.toLowerCase()));
  for (const j of due.slice(0, 3)) {
    chrome.notifications.create(`nudge:${j.id}`, {
      type: 'basic',
      iconUrl: 'icons/icon128.png',
      title: `No word from ${j.company}?`,
      message: `You applied for ${j.title} a week ago. A short note to someone on the team helps your application get read. Open the job and press Check it.`,
      priority: 1,
    });
    await db.discovered.update(j.id, { nudgedAt: Date.now() });
  }
}

/** Gmail power mode: mark replies first, so nobody gets a follow-up reminder for a thread that was answered. */
async function checkGmailReplies() {
  const before = (await getSettings()).gmail;
  if (!before || before.needsReconnect) return;
  try {
    for (const { record } of await pollGmailReplies()) {
      chrome.notifications.create(`reply:${record.id}`, {
        type: 'basic',
        iconUrl: 'icons/icon128.png',
        title: `${record.recipientName} replied`,
        message: `About ${record.jobTitle} at ${record.companyName}. Follow-ups stopped.`,
        priority: 2,
      });
    }
  } catch (err) {
    if (err instanceof GmailNeedsReconnect) {
      chrome.notifications.create('gmail-reconnect', {
        type: 'basic',
        iconUrl: 'icons/icon128.png',
        title: 'Reconnect Gmail',
        message: 'Hirivo can’t check your replies until you reconnect Gmail (Settings → Gmail).',
        priority: 1,
      });
    }
  }
}

async function checkFollowups() {
  await checkGmailReplies();
  await nudgeAfterApplying().catch(() => undefined);
  const open = await db.outreach.where('status').equals('SENT').toArray();
  const settings = await getSettings();
  const autoSend = Boolean(settings.autopilot?.enabled && settings.autopilot.sendEmails && (await gmailConnected()));
  for (const r of open) {
    const stage = dueFollowupStage(r);
    if (stage === 0 || (r.notifiedStage ?? 0) >= stage) continue;
    // Autopilot's own emails get their follow-ups sent in the same thread; replies stop them first.
    if (autoSend && r.autopilot && r.gmailThreadId) {
      try {
        const note = followupText(r, stage, settings.userFullName).body.split('\n\n---\n')[0];
        const d = await draftFollowupInThread(r, note);
        await sendDraft(d.draftId);
        await markFollowupSent(r, stage);
        continue;
      } catch {
        /* fall back to the reminder below */
      }
    }
    chrome.notifications.create(`followup:${r.id}:${stage}`, {
      type: 'basic',
      iconUrl: 'icons/icon128.png',
      title: stage === 1 ? `Time to follow up with ${r.recipientName}` : `Last follow-up for ${r.companyName}`,
      message: `${r.jobTitle} at ${r.companyName}. Your follow-up is ready in Hirivo → Tracker.`,
      priority: 1,
    });
    await db.outreach.update(r.id, { notifiedStage: stage });
  }
}

async function updateBadge() {
  const [open, companies] = await Promise.all([db.outreach.where('status').equals('SENT').toArray(), db.watchlist.toArray()]);
  const due = open.filter((r) => dueFollowupStage(r) > 0).length;
  const fresh = companies.reduce((n, c) => n + c.newRoleIds.length, 0);
  const count = due + fresh;
  await chrome.action.setBadgeBackgroundColor({ color: due > 0 ? '#9A5A00' : '#0A714B' });
  await chrome.action.setBadgeText({ text: count > 0 ? String(Math.min(count, 99)) : '' });
}

function toBase64(bytes: Uint8Array) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

async function resumeAsBase64() {
  const file = await db.resumeFiles.get('primary');
  if (!file) return {};
  return { name: file.name, type: file.type, base64: toBase64(new Uint8Array(await file.data.arrayBuffer())) };
}

/** Marks the job as applied when its site shows a success page, however the user got to the form. */
async function markApplied(pageUrl: string, tabId?: number) {
  if (tabId !== undefined && (await workTabs())[tabId]) return; // Automation's own; it keeps its own record
  // One Hirivo filled and the user sent themselves: it must never be sent again.
  const page = jobIdOf(pageUrl);
  const open = await db.autopilot.where('status').anyOf('needs-you', 'queued', 'skipped').toArray();
  const mine = open.find((j) => tabId !== undefined && (j.tabId === tabId || j.watchTab === tabId)) || open.find((j) => j.id === page || (j.formUrl && jobIdOf(j.formUrl) === page));
  if (mine) {
    await logStep(mine.id, 'You submitted it.', 'ok', { status: 'done', applied: true, ready: undefined, declined: undefined, tabId: undefined, needs: undefined, asks: undefined, stage: undefined });
    void startAutopilot(); // there is room for the next one
    for (const d of await db.discovered.toArray()) if (d.status !== 'applied' && [mine.id, page].includes(jobIdOf(d.url))) await db.discovered.update(d.id, { status: 'applied', appliedAt: Date.now() });
    return;
  }
  const applying = await db.discovered.where('status').equals('applying').toArray();
  if (applying.length === 0) return;
  const boardKey = (u: string) => {
    try {
      const url = new URL(u);
      return `${url.hostname.replace(/^(job-boards|boards)\./, '')}/${url.pathname.split('/').filter(Boolean)[0] || ''}`;
    } catch {
      return '';
    }
  };
  const key = boardKey(pageUrl);
  const match = applying.find((j) => boardKey(j.url) === key) || (applying.length === 1 ? applying[0] : undefined);
  if (match) await db.discovered.update(match.id, { status: 'applied', appliedAt: Date.now() });
}

// ---------- Autopilot ----------

/** Starts (or nudges) the offscreen runner when there's work and Autopilot is on. */
async function startAutopilot(show = false) {
  const on = Boolean((await getSettings()).autopilot?.enabled);
  const pending = (await db.autopilot.where('status').anyOf('queued', 'working').toArray()).filter((j) => on || j.solo);
  if (!pending.length) return;
  if (show) await setFollowing(true);
  await ensureOffscreen();
  chrome.runtime.sendMessage({ target: 'offscreen', action: 'AP_RUN' }).catch(() => undefined);
}

async function ensureOffscreen() {
  const exists = await (chrome.offscreen as any).hasDocument?.().catch(() => false);
  if (exists) return;
  await chrome.offscreen
    .createDocument({ url: 'offscreen.html', reasons: [chrome.offscreen.Reason.DOM_PARSER], justification: 'Reads job-site results and company websites for the saved search and Autopilot.' })
    .catch(() => undefined); // already open
  await sleep(800); // let its message listener register before the first message
}

// At most two background tabs at a time, so a search never floods the browser.
let tabsInUse = 0;
const tabWaiters: (() => void)[] = [];
async function withTabSlot<T>(fn: () => Promise<T>): Promise<T> {
  if (tabsInUse >= 2) await new Promise<void>((r) => tabWaiters.push(r));
  tabsInUse++;
  try {
    return await fn();
  } finally {
    tabsInUse--;
    tabWaiters.shift()?.();
  }
}

/** Reads the job cards on a job-site results page in a background tab, then closes it. */
async function scrapeInTab(url: string) {
  return withTabSlot(async () => {
    const tab = await chrome.tabs.create({ url, active: false });
    try {
      await waitForLoad(tab.id!);
      await sleep(2500); // results render after load on most job sites
      const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id! }, func: extractJobListFromPage });
      return r?.result ?? { host: new URL(url).hostname, jobs: [] };
    } finally {
      chrome.tabs.remove(tab.id!).catch(() => undefined);
    }
  });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function waitForLoad(tabId: number, timeoutMs = 30_000) {
  return new Promise<void>((resolve) => {
    const done = () => {
      chrome.tabs.onUpdated.removeListener(listener);
      clearTimeout(timer);
      resolve();
    };
    const listener = (id: number, info: chrome.tabs.TabChangeInfo) => id === tabId && info.status === 'complete' && done();
    const timer = setTimeout(done, timeoutMs);
    chrome.tabs.onUpdated.addListener(listener);
    chrome.tabs.get(tabId).then((t) => t.status === 'complete' && done(), done);
  });
}

async function readPageInTab(url: string) {
  const tab = await chrome.tabs.create({ url, active: false });
  try {
    await waitForLoad(tab.id!);
    await sleep(2500); // single-page boards render after load
    const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id! }, func: extractJobFromPage });
    return r?.result ?? null;
  } finally {
    chrome.tabs.remove(tab.id!).catch(() => undefined);
  }
}

/** Presses of Submit per application tab: a page that reloads itself must never lead to a third. */
const pressed = new Map<number, number>();
const MAX_PRESSES = 2;

/** Makes sure the form filler is on the page (built in on hiring systems, added on other company sites). */
async function fillerReady(tabId: number): Promise<boolean> {
  for (let i = 0; i < 4; i++) {
    const r = await chrome.tabs.sendMessage(tabId, { action: 'FILLER_READY' }, { frameId: 0 }).catch(() => undefined);
    if (r?.ready) return true;
    if (i === 1) await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] }).catch(() => undefined);
    await sleep(800);
  }
  return false;
}

// ---------- letting the user watch ----------
// The application is worked on in a real tab with a card that says what is happening. The same tab
// goes on to the next application, so whoever is looking at it keeps watching, and whoever has moved
// to another tab is never pulled back. A new tab comes to the front only after the user pressed
// Start, Apply for me or Watch, or when the one they were watching was left to them to finish.

interface Watching {
  tabs: Record<string, string>; // tab id → job id. Kept in session storage because this worker sleeps.
  spare?: number; // a finished tab, for the next application
  front?: boolean; // the next new tab may come to the front…
  from?: number; // …if the user is still on this one
}
const watching = async (): Promise<Watching> => ({ tabs: {}, ...((await chrome.storage.session.get('watching')).watching as Watching | undefined) });
let turn: Promise<unknown> = Promise.resolve();
/** One change at a time: two at once would undo each other. */
const setWatching = (change: (w: Watching) => Partial<Watching>) => (turn = turn.catch(() => undefined).then(async () => {
  const w = await watching();
  await chrome.storage.session.set({ watching: { ...w, ...change(w) } });
}));
const setFollowing = (front: boolean, from?: number) => setWatching(() => ({ front, from }));
const workTabs = async () => (await watching()).tabs;
const setWorkTab = (tabId: number, jobId?: string) => setWatching(({ tabs: { [tabId]: _, ...others }, spare }) => ({ tabs: jobId ? { ...others, [tabId]: jobId } : others, spare: spare === tabId ? undefined : spare }));
const tabNow = (tabId?: number) => (tabId === undefined ? Promise.resolve(undefined) : chrome.tabs.get(tabId).catch(() => undefined));

/** May a new tab take the user's screen? Not while they are on another page, or typing in this one. */
async function mayComeForward(): Promise<boolean> {
  const { front, from } = await watching();
  if (!front || (await getSettings()).autopilot?.watch === false) return false;
  if (from === undefined) return true;
  if (!(await tabNow(from))?.active) return false;
  const r = await chrome.tabs.sendMessage(from, { action: 'USER_BUSY' }, { frameId: 0 }).catch(() => undefined);
  return !r?.busy;
}

/** The tab this job is worked on in: the one already open for it, the last finished one, or a new one. */
async function openWorkTab(url: string, jobId?: string, own = false): Promise<number> {
  if (!jobId) return (await chrome.tabs.create({ url, active: false })).id!;
  let tab = await tabNow((await db.autopilot.get(jobId))?.watchTab);
  if (!tab && !own) tab = await tabNow((await watching()).spare);
  if (tab) {
    if (tab.url !== url && tab.pendingUrl !== url) await chrome.tabs.update(tab.id!, { url });
    if (own || (await mayComeForward())) await bringForward(tab.id!);
  } else tab = await chrome.tabs.create({ url, active: own || (await mayComeForward()) });
  if (!own) await setFollowing(false);
  await setWorkTab(tab.id!, jobId);
  await db.autopilot.update(jobId, { watchTab: tab.id });
  return tab.id!;
}

/** Done with this tab: kept for the next application, or closed unless the user is looking at it. */
async function releaseWorkTab(tabId: number, reuse: boolean) {
  const tab = await tabNow(tabId);
  if (reuse && tab && (await nextQueued())) return void (await setWatching(() => ({ spare: tabId })));
  await setWorkTab(tabId);
  if (tab && (!tab.active || !reuse)) await chrome.tabs.remove(tabId).catch(() => undefined);
}

async function bringForward(tabId: number) {
  const tab = await chrome.tabs.update(tabId, { active: true }).catch(() => undefined);
  if (tab?.windowId !== undefined) await chrome.windows.update(tab.windowId, { focused: true }).catch(() => undefined);
  return tab;
}

/** What the card on a work tab shows. Undefined on every other page. */
async function workOn(tabId?: number) {
  const jobId = tabId === undefined ? undefined : (await workTabs())[tabId];
  const job = jobId ? await db.autopilot.get(jobId) : undefined;
  if (!job) return {};
  const submits = (await getSettings())?.autopilot?.autoSubmit === true && job.status !== 'needs-you';
  const next = job.status === 'done' ? await nextQueued() : undefined;
  return { work: { submits, next: next && { company: next.company, startsAt: next.startsAt }, title: job.title, company: job.company, status: job.status, stage: job.stage, steps: job.steps.slice(-12).map(({ text, tone }) => ({ text, tone })), emailed: job.emailed.length } };
}

/** The user's no, on the card: nothing more is done for this job. */
async function decline(url: string, tabId?: number) {
  const page = jobIdOf(url);
  const rows = await db.autopilot.toArray();
  const job = rows.find((j) => tabId !== undefined && (j.tabId === tabId || j.watchTab === tabId)) || rows.find((j) => j.id === page || (j.formUrl && jobIdOf(j.formUrl) === page));
  if (!job || job.applied) return;
  await logStep(job.id, 'You chose not to submit this one.', 'neutral', { status: 'skipped', declined: true, ready: undefined, tabId: undefined, needs: undefined, asks: undefined, stage: undefined });
  await startAutopilot();
}

// The tab a filled form was in is gone: the Tracker fills it in again when the user wants it.
chrome.tabs.onRemoved.addListener(async (tabId) => {
  if (await db.autopilot.filter((j) => j.tabId === tabId).modify({ tabId: undefined })) await startAutopilot();
});

// ---------- jobs whose form only the portal knows ----------
// Hirivo opens the posting and does nothing there. When the user presses Apply on it and that opens
// the company's own site, Hirivo carries on in that new tab.

interface Handoff {
  tabId: number; // the posting
  jobId: string;
  at: number;
}
const HANDOFF_MS = 15 * 60_000;

async function openPortal(job: AutopilotJob) {
  const tab = await chrome.tabs.create({ url: job.url, active: true });
  await chrome.storage.session.set({ handoff: { tabId: tab.id!, jobId: job.id, at: Date.now() } satisfies Handoff });
}

chrome.tabs.onCreated.addListener(async (tab) => {
  const handoff = (await chrome.storage.session.get('handoff')).handoff as Handoff | undefined;
  if (!handoff || tab.id === undefined || tab.openerTabId !== handoff.tabId || Date.now() - handoff.at > HANDOFF_MS) return;
  const anySite = await chrome.permissions.contains({ origins: ['https://*/*'] });
  // It usually passes through a redirect or two first.
  for (let i = 0; i < 20; i++) {
    await sleep(500);
    const now = await tabNow(tab.id);
    if (!now) return;
    if (now.status !== 'complete' || !now.url || !canApplyAt(now.url, anySite)) continue;
    const job = await db.autopilot.get(handoff.jobId);
    if (!job || job.applied) return;
    await chrome.storage.session.remove('handoff');
    await logStep(job.id, `You opened ${job.company}’s own form, so Hirivo is filling it in.`, 'ok', { formUrl: now.url, watchTab: tab.id, tabId: undefined });
    return finishForm(job.id);
  }
});

/** Finishing by hand: the form again, filled as far as Hirivo can, in front, with Submit left to the user. */
async function finishForm(jobId: string) {
  const job = await db.autopilot.get(jobId);
  if (!job) return;
  const kept = job.tabId !== undefined ? await bringForward(job.tabId) : undefined;
  if (kept) return;
  const url = job.formUrl || job.url;
  if (!canApplyAt(url, await chrome.permissions.contains({ origins: ['https://*/*'] }))) return openPortal(job);
  const r = await applyInTab(url, false, true, jobId, true);
  const required = r.left.filter((l) => l.required);
  await db.autopilot.update(jobId, { tabId: r.tabId, watchTab: undefined, progress: undefined, ready: r.status === 'ready', needs: r.status === 'ready' ? READY : r.needs || job.needs, asks: asksOf(required), updatedAt: Date.now() });
}

/**
 * Opens an application and sees it through: from the job page to its form, across page loads when
 * the form has steps on separate pages, to the confirmation or the one thing only the user can do.
 */
async function applyInTab(url: string, submit: boolean, keepTab = true, jobId?: string, own = false): Promise<ApplyReport> {
  const anySite = await chrome.permissions.contains({ origins: ['https://*/*'] });
  const tabId = await openWorkTab(url, jobId, own);
  const none = { filled: 0, written: 0, left: [] };
  let report: ApplyReport | undefined;
  pressed.set(tabId, 0);
  const visited = new Set([url]);
  try {
    for (let pageNo = 0; pageNo < 8 && !report; pageNo++) {
      await waitForLoad(tabId);
      await sleep(2500);
      const now = (await chrome.tabs.get(tabId).catch(() => undefined))?.url || '';
      if (now && !canApplyAt(now, anySite)) {
        report = { ...none, status: 'needs-you', needs: portalOf(now) ? `Apply on ${portalOf(now)}` : 'Apply on the company site' };
        break;
      }
      if (!(await fillerReady(tabId))) break;
      const r = await chrome.tabs.sendMessage(tabId, { action: 'AUTOPILOT_FILL', submit, presses: MAX_PRESSES - (pressed.get(tabId) || 0) }, { frameId: 0 }).catch(() => undefined);
      if (!r) continue; // the page moved on while it was being filled: carry on with the next one
      if (r.status !== 'follow') report = r;
      else if (visited.has(r.url) || !canApplyAt(r.url, anySite)) report = { ...none, status: 'needs-you', needs: portalOf(r.url) ? `Apply on ${portalOf(r.url)}` : 'Apply on the company site' };
      else {
        visited.add(r.url);
        await chrome.tabs.update(tabId, { url: r.url });
        await sleep(500);
      }
    }
  } finally {
    pressed.delete(tabId);
  }
  if (!report) return { ...none, status: 'failed', error: 'the form page never answered', tabId };
  if (report.status === 'submitted') {
    await sleep(5000); // long enough to see the confirmation
    await releaseWorkTab(tabId, true);
    return { ...report, tabId: undefined };
  }
  if (report.status === 'paused') return { ...report, tabId };
  const looking = Boolean(jobId && (await tabNow(tabId))?.active);
  // A filled form waits in its tab for the user's yes or no.
  if (!keepTab && !looking && report.status !== 'ready') {
    await releaseWorkTab(tabId, false);
    return { ...report, tabId: undefined };
  }
  // Left for the user to finish, right where they are looking. The next application gets its own tab.
  await setWorkTab(tabId);
  if (looking && !own) await setFollowing(true, tabId);
  return { ...report, tabId };
}

async function sendEmail(m: { to: string; subject: string; body: string; attachResume: boolean }) {
  const attachment = m.attachResume ? await resumeAttachment() : undefined;
  const draft = await createDraft({ to: m.to, subject: m.subject, body: m.body, attachment });
  const sent = await sendDraft(draft.draftId);
  return { draftId: draft.draftId, threadId: sent.threadId || draft.threadId };
}

chrome.notifications.onClicked.addListener(async (id) => {
  chrome.notifications.clear(id);
  // An Autopilot job that needs one step: bring its form tab forward.
  if (id.startsWith('autopilot:')) {
    const job = await db.autopilot.get(id.split(':').slice(1, -1).join(':'));
    if (job?.tabId) {
      const tab = await chrome.tabs.update(job.tabId, { active: true }).catch(() => undefined);
      if (tab?.windowId !== undefined) await chrome.windows.update(tab.windowId, { focused: true }).catch(() => undefined);
      if (tab) return;
    }
  }
  const win = await chrome.windows.getLastFocused();
  if (win.id !== undefined) await chrome.sidePanel.open({ windowId: win.id }).catch(() => undefined);
});

const ownPage = (sender: chrome.runtime.MessageSender) => sender.id === chrome.runtime.id && (sender.url || '').startsWith(chrome.runtime.getURL(''));

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  // Sending mail, opening tabs and starting searches are for Hirivo's own pages. A form page only
  // ever gets answers for itself.
  if (/^(AP_START|AP_READ_PAGE|AP_APPLY|AP_OPEN|AP_CLOSE|AP_WATCH|AP_FINISH|AP_PORTAL|AP_PAUSED|AP_SEND|AP_NOTIFY|SEARCH_START|SEARCH_DONE|TAB_SCRAPE)$/.test(request?.action) && !ownPage(sender)) return false;
  if (request.action === 'STILL_FILLING') return false;
  if (request.action === 'AP_PRESSING') {
    const tabId = sender.tab?.id;
    // Asked right before every Submit: not after Pause, and never for a tab this worker lost track of.
    (async () => {
      const jobId = tabId === undefined ? undefined : (await workTabs())[tabId];
      const ok = tabId !== undefined && pressed.has(tabId) && (pressed.get(tabId) || 0) < MAX_PRESSES && (!jobId || (await mayAct(jobId)));
      if (ok) pressed.set(tabId!, (pressed.get(tabId!) || 0) + 1);
      return { ok };
    })().then(sendResponse, () => sendResponse({ ok: false }));
    return true;
  }
  if (request.action === 'GET_WORK') {
    workOn(sender.tab?.id).then(sendResponse, () => sendResponse({}));
    return true;
  }
  if (request.action === 'AP_PROGRESS') {
    workTabs()
      .then((tabs) => {
        const jobId = tabs[String(sender.tab?.id)];
        const { done, total, now } = request;
        return jobId ? db.autopilot.update(jobId, { progress: { done: Number(done) || 0, total: Number(total) || 0, now: now ? String(now).slice(0, 120) : undefined }, updatedAt: Date.now() }) : 0;
      })
      .then(() => sendResponse({}), () => sendResponse({}));
    return true;
  }
  if (request.action === 'AP_PAUSE') {
    // The Pause button on the card: the same as the one on Home.
    pauseAll().then(() => sendResponse({}), () => sendResponse({}));
    return true;
  }
  if (request.action === 'AP_DECLINE') {
    decline(String(request.url || ''), sender.tab?.id).then(() => sendResponse({}), () => sendResponse({}));
    return true;
  }
  if (request.action === 'REMEMBER_ANSWERS') {
    rememberAnswers(Array.isArray(request.answers) ? request.answers : [])
      .then(async (n) => {
        if (await resumeAnswered(jobIdOf(sender.tab?.url || sender.url || ''))) await startAutopilot();
        sendResponse({ saved: n });
      })
      .catch(() => sendResponse({ saved: 0 }));
    return true;
  }
  if (request.action === 'GET_COVER_LETTER') {
    coverLetterFile(request.job)
      .then((f) => sendResponse(f ? { name: f.name, type: f.type, base64: toBase64(f.data) } : {}))
      .catch(() => sendResponse({}));
    return true;
  }
  if (request.action === 'GET_FILL_PROFILE') {
    Promise.all([getSettings(), db.resumes.get('primary'), sourceForUrl(String(request.url || '')), jobForPage(String(request.url || '')), savedAnswers()])
      .then(([settings, resume, source, job, saved]) =>
        sendResponse({ success: true, profile: { ...buildFillProfile(settings, resume?.rawText), saved }, source, context: fillJobContext(settings, job?.location || String(request.jobLocation || '')) })
      )
      .catch((err) => sendResponse({ success: false, error: err.message }));
    return true;
  }
  if (request.action === 'FORM_ANSWERS') {
    answerFormQuestions(request.request)
      .then(sendResponse)
      .catch((err) => sendResponse({ answers: {}, error: err.message }));
    return true;
  }
  if (request.action === 'GET_AUTOFILL_SETTINGS') {
    getSettings().then((s) => sendResponse({ autoFill: s.autoFillForms !== false }));
    return true;
  }
  if (request.action === 'GET_RESUME_FILE') {
    resumeAsBase64().then(sendResponse, () => sendResponse({}));
    return true;
  }
  if (request.action === 'APPLICATION_SUBMITTED') {
    markApplied(String(request.url || ''), sender.tab?.id).finally(() => sendResponse({ success: true }));
    return true;
  }
  const reply = (p: Promise<unknown>) => {
    p.then((r) => sendResponse(r ?? {}), (err) => sendResponse({ error: err?.message || String(err) }));
    return true;
  };
  if (request.action === 'AP_START') return reply(startAutopilot(Boolean(request.show)));
  if (request.action === 'AP_OPEN') return reply(
      openWorkTab(String(request.url), String(request.jobId)).then(async (tabId) => {
        await waitForLoad(tabId);
        await fillerReady(tabId); // so the card can say what is happening before the form is filled
      })
    );
  if (request.action === 'AP_CLOSE')
    return reply(
      (async () => {
        // Only a tab still marked as being worked on: one left for the user to finish is theirs.
        const jobId = String(request.jobId);
        const waiting = (await db.autopilot.get(jobId))?.status === 'queued'; // paused: the form stays as it is
        const { tabs, spare } = await watching();
        for (const [tabId, id] of Object.entries(tabs)) if (id === jobId && Number(tabId) !== spare) await (waiting ? setWorkTab(Number(tabId)) : releaseWorkTab(Number(tabId), true));
      })()
    );
  if (request.action === 'AP_WATCH') return reply(bringForward(Number(request.tabId)));
  if (request.action === 'AP_PORTAL')
    return reply(
      (async () => {
        const job = await db.autopilot.get(String(request.jobId));
        if (!job || !(await mayComeForward())) return { opened: false };
        await openPortal(job);
        await setFollowing(false);
        return { opened: true };
      })()
    );
  if (request.action === 'AP_FINISH') return reply(finishForm(String(request.jobId)));
  if (request.action === 'AP_PAUSED')
    return reply(workTabs().then((tabs) => Promise.all(Object.keys(tabs).map((id) => chrome.tabs.sendMessage(Number(id), { action: 'PAUSE_FILL' }, { frameId: 0 }).catch(() => undefined)))));
  if (request.action === 'SEARCH_START') return reply(startSearch('user'));
  if (request.action === 'TAB_SCRAPE') return reply(scrapeInTab(String(request.url)));
  if (request.action === 'SEARCH_DONE') {
    // LinkedIn asked for a pause: go back for the rest in half an hour, and to LinkedIn only.
    if (request.linkedinLimited) chrome.alarms.create(LINKEDIN_RETRY_ALARM, { delayInMinutes: 30 });
    else chrome.alarms.clear(LINKEDIN_RETRY_ALARM);
  }
  if (request.action === 'SEARCH_DONE') return reply(searchDone(request.reason, request.newTopMatches || [], request.handedOver || []));
  if (request.action === 'AP_CAN_READ') return reply(chrome.permissions.contains({ origins: ['https://*/*'] }).then((ok) => ({ ok })));
  if (request.action === 'AP_READ_PAGE') return reply(readPageInTab(String(request.url)).then((page) => ({ page })));
  if (request.action === 'AP_APPLY') return reply(applyInTab(String(request.url), Boolean(request.submit), request.keepTab !== false, request.jobId ? String(request.jobId) : undefined));
  if (request.action === 'AP_SEND') return reply(sendEmail(request));
  if (request.action === 'AP_NOTIFY') {
    chrome.notifications.create(`autopilot:${request.jobId}:${Date.now()}`, { type: 'basic', iconUrl: 'icons/icon128.png', title: String(request.title), message: String(request.message), priority: 1 });
    sendResponse({});
    return false;
  }
  if (request.action === 'REFRESH_BADGE') {
    updateBadge().finally(() => sendResponse({ success: true }));
    return true;
  }
  return false;
});
