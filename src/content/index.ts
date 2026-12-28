// Content script for application pages: the ATS hosts in the manifest, and any other company form
// Hirivo opens for the user once they allowed reading websites. It never runs on LinkedIn.
// "Fill with Hirivo" answers every question it can: saved answers first, then answers written from
// the resume by the user's own AI key. What it must never do is listed in formEngine.ts.
// Job-page reading lives in extractJob.ts and runs only when the user clicks Analyze.

import { base64ToFile, SUCCESS_TEXT } from './formFill';
import { belongsTo, countryOf, findNextButton, findSubmitButton } from './formEngine';
import { answersNow, answersToRemember, applyThrough, emptyReport, fillPage, readJobPage, writeAnswers, type FillInput, type Outcome, type Report } from './fillRun';
import { cardShown, drawCard, type CardActions, type CardState, type Work } from './card';
import { clearRing, makeShow, onScreen, pointTo } from './show';
import type { AskResponse, FillJobContext, FillProfile } from './profileTypes';

const send = <T = any>(message: Record<string, unknown>) =>
  new Promise<T>((resolve) => {
    try {
      chrome.runtime.sendMessage(message, (r) => resolve(chrome.runtime.lastError ? (undefined as T) : r));
    } catch {
      resolve(undefined as T); // the extension was updated or reloaded; this page needs a refresh
    }
  });

// ---------- the card and the ring ----------

let state: CardState = {};
let closed = false; // the user closed the card: it stays closed until they ask for something
const actions: CardActions = {
  write: () => void (lastInput && lastReport && watched(() => writeAnswers(lastReport!, lastInput!))),
  again: () => void fillThisPage(true),
  pause: () => {
    stopped = true;
    send({ action: 'AP_PAUSE' });
    draw({ sendingIn: undefined, ...(running ? {} : { outcome: 'paused' as const }) });
  },
  submit: () => approve(),
  decline: () => decline(),
  closed: () => void (closed = true),
};
function draw(patch: Partial<CardState> = {}) {
  state = { ...state, ...patch, goes: !findSubmitButton() && findNextButton() ? 'on' : 'out' };
  if (!closed) drawCard(state, actions);
}

// ---------- filling ----------

let running = false;
let lastReport: Report | null = null;
let lastInput: FillInput | null = null;
let stopped = false; // Pause was pressed, here or in the side panel

const fileFrom = async (message: Record<string, unknown>) => {
  const f = await send<{ name?: string; type?: string; base64?: string }>(message);
  return f?.base64 && f.name ? base64ToFile(f.base64, f.name, f.type || 'application/pdf') : undefined;
};

/** The user's profile and what Hirivo knows about this job; undefined when there's nothing to fill with yet. */
async function prepare(): Promise<FillInput | undefined> {
  const job = readJobPage();
  const res = await send<{ profile?: FillProfile; source?: string; context?: FillJobContext }>({ action: 'GET_FILL_PROFILE', url: location.href, jobLocation: job.location });
  if (!res?.profile) return undefined;
  if (!res.profile.email && !res.profile.fullName) {
    // Say so once instead of listing every field as missing.
    draw({ filling: false, report: { ...emptyReport(), error: 'Set up Hirivo first: upload your resume in the Hirivo side panel, then press “Fill this page again”.' } });
    return undefined;
  }
  const input: FillInput = {
    profile: res.profile,
    ctx: { ...res.context, company: job.company, jobCountry: res.context?.jobCountry || countryOf(job.location), source: res.source },
    job,
    helpers: {
      ask: (request) => send<AskResponse>({ action: 'FORM_ANSWERS', request }),
      resume: () => fileFrom({ action: 'GET_RESUME_FILE' }),
      coverLetter: ({ title, company, description }) => fileFrom({ action: 'GET_COVER_LETTER', job: { title, company, description, url: location.href } }),
      changed: (report) => {
        lastReport = report;
        draw({ report });
        tellProgress(report);
      },
      show: makeShow(),
      stopped: () => stopped,
    },
  };
  lastInput = input;
  return input;
}

let told = 0;
/** For the side panel: how far this form is. At most twice a second, and only for Automation's own tabs. */
function tellProgress(report: Report) {
  if (!state.work || Date.now() - told < 500) return;
  told = Date.now();
  const done = report.profile.length + report.ai.length;
  send({ action: 'AP_PROGRESS', done, total: Math.max(done, report.total || 0), now: report.now || report.status });
}

/** One fill at a time: two would type over each other. */
async function once<T>(work: () => Promise<T>): Promise<T | undefined> {
  if (running) return undefined;
  running = true;
  try {
    return await work();
  } finally {
    running = false;
  }
}

/** Runs a fill with the card saying so, and tidies up after it. */
const watched = <T>(work: () => Promise<T>) =>
  once(async () => {
    draw({ filling: true, outcome: undefined, needs: undefined });
    try {
      return await work();
    } finally {
      clearRing();
      draw({ filling: false });
    }
  });

const fillThisPage = (withAi: boolean) => {
  if (running) return Promise.resolve();
  closed = stopped = false;
  return watched(async () => {
    const input = await prepare();
    if (!input) return;
    const report = emptyReport();
    await fillPage(report, input, { withAi });
    rememberFrom(report, input.job.company);
  });
};

// ---------- learning from the user ----------

/** Every field the user themselves clicked or typed in on this page. */
const touched = new Set<Element>();
let learning: { report: Report; company: string; before: Map<string, string | string[] | undefined> } | null = null;
let sentAnswers = '';
let saveTimer: ReturnType<typeof setTimeout> | undefined;

/** Hirivo is done with the page: what changes from here on is the user's own. */
const rememberFrom = (report: Report, company: string) => void (learning = { report, company, before: answersNow() });

function learn() {
  clearTimeout(saveTimer);
  if (running || !touched.size || !hasApplicationForm()) return;
  learning ??= { report: emptyReport(), company: readJobPage().company, before: new Map() };
  const answers = answersToRemember(learning.report, learning.company, (q) => [...touched].some((t) => t.isConnected && belongsTo(q, t)), learning.before);
  const now = JSON.stringify(answers);
  if (!answers.length || now === sentAnswers) return;
  sentAnswers = now;
  send({ action: 'REMEMBER_ANSWERS', answers });
}

/** Only what the user did, never Hirivo's own filling. */
function onUser(e: Event) {
  const target = e.composedPath()[0];
  if (!e.isTrusted || !(target instanceof Element) || target.closest('#hirivo-fill-report')) return;
  if (e.type !== 'focusout') touched.add(target);
  // The page may be gone a moment after Submit is pressed.
  if (e.type === 'click' && findSubmitButton()?.contains(target)) return learn();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(learn, 700);
}

// ---------- the user's yes or no ----------

/** "Submit application" on the card: the form goes out exactly as it is on the page. */
function approve() {
  if (running) return;
  learn();
  closed = stopped = false;
  void watched(async () => {
    const input = lastInput ?? (await prepare());
    if (!input) return;
    const report = lastReport ?? emptyReport();
    draw({ sending: true });
    try {
      const helpers = { ...input.helpers, show: undefined, beforeSubmit: undefined };
      const result = await applyThrough({ ...input, helpers }, { submit: true, approved: true, presses: 2, report });
      draw({ report, sending: false, outcome: result.status === 'follow' ? 'needs-you' : result.status, needs: result.needs });
      if (result.status === 'submitted') {
        reported = true;
        send({ action: 'APPLICATION_SUBMITTED', url: location.href, title: document.title });
      } else rememberFrom(report, input.job.company);
    } finally {
      draw({ sending: false });
    }
  });
}

function decline() {
  send({ action: 'AP_DECLINE', url: location.href });
  clearRing();
  draw({ outcome: 'declined' });
}

// ---------- page wiring ----------

function hasApplicationForm() {
  return Boolean(document.querySelector('input[type="email"], input[name*="email" i], input[type="file"]'));
}

function addButton() {
  if (document.getElementById('hirivo-float-trigger') || !hasApplicationForm()) return;
  const btn = document.createElement('button');
  btn.id = 'hirivo-float-trigger';
  btn.type = 'button';
  btn.textContent = 'Fill with Hirivo';
  Object.assign(btn.style, {
    position: 'fixed',
    bottom: '20px',
    right: '20px',
    background: '#0a714b',
    color: '#ffffff',
    border: '0',
    borderRadius: '9999px',
    padding: '9px 16px',
    font: '500 13px system-ui, -apple-system, sans-serif',
    cursor: 'pointer',
    boxShadow: '0 4px 14px rgba(14, 17, 22, 0.2)',
    zIndex: '2147483646',
  });
  btn.addEventListener('click', () => {
    btn.remove();
    fillThisPage(true);
  });
  document.body.appendChild(btn);
}

// Wait for single-page forms (Ashby, Lever) to render. With autofill on, fill the profile answers
// once on open and offer the AI answers as a button (they use the user's AI quota).
let autoFilled = false;
let reported = false;
let scheduled = false;
const observer = new MutationObserver(() => {
  if (scheduled) return;
  scheduled = true;
  setTimeout(() => {
    scheduled = false;
    tick();
  }, 500);
});
async function tick() {
  // A confirmation page has no application form left on it; a job page that merely says
  // "applications received on a rolling basis" still has one.
  if (!reported && !hasApplicationForm() && SUCCESS_TEXT.test(document.body.innerText.slice(0, 5000))) {
    reported = true;
    send({ action: 'APPLICATION_SUBMITTED', url: location.href, title: document.title });
  }
  if (!hasApplicationForm() || cardShown() || following) return;
  if (autoFilled) return addButton();
  autoFilled = true;
  // Automation fills this one itself, when it gets to it.
  if ((await send<{ work?: Work }>({ action: 'GET_WORK' }))?.work) return;
  const settings = await send<{ autoFill?: boolean }>({ action: 'GET_AUTOFILL_SETTINGS' });
  if (settings?.autoFill) setTimeout(() => fillThisPage(false), 800);
  else addButton();
}

// ---------- Automation: fill every step, check, submit ----------

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

let following = false;
let typedAt = 0;
/** On a tab Automation works in: shows every step on the page, from checking the company to the next job. */
async function followWork() {
  if (following) return;
  following = true;
  for (let quiet = 0; quiet < 3; ) {
    if (state.work && !closed && !document.getElementById('hirivo-fill-report')) draw();
    const work = (await send<{ work?: Work }>({ action: 'GET_WORK' }))?.work;
    if (work) {
      quiet = 0;
      if (JSON.stringify(work) !== JSON.stringify(state.work) || work.next) draw({ work });
    } else {
      // Not (or no longer) being worked on. What the card says about the form stays.
      if (!state.work) break;
      quiet++;
    }
    await pause(1500);
  }
  following = false;
  if (state.work?.status === 'working' && !state.outcome) draw({ outcome: 'paused' });
  tick(); // a form the user opened themselves is filled as usual
}

/** Five seconds to stop it, when someone is looking. */
async function lastLook(): Promise<boolean> {
  clearRing();
  for (let s = 5; s > 0 && onScreen() && !stopped; s--) {
    draw({ sendingIn: s });
    await pause(1000);
  }
  draw({ sendingIn: undefined });
  return !stopped;
}

async function automaticFill(submit: boolean, presses: number): Promise<Outcome> {
  for (let i = 0; i < 120 && running; i++) await pause(500); // let an on-open fill finish first
  // The background worker sleeps after 30 quiet seconds; a long form must not outlive it.
  stopped = false;
  followWork();
  const awake = setInterval(() => send({ action: 'STILL_FILLING' }), 20_000);
  try {
    let yours: Report['pendingAi'][number] | undefined;
    let readFirst: typeof yours;
    const out = await watched(async () => {
      const input = await prepare();
      if (!input) return undefined;
      input.helpers.beforeSubmit = lastLook;
      const report = emptyReport();
      const result = await applyThrough(input, { submit, presses, report, pressing: async () => (await send<{ ok?: boolean }>({ action: 'AP_PRESSING' }))?.ok === true });
      if (result.status !== 'follow') draw({ report, outcome: result.status, needs: result.needs });
      if (result.status !== 'submitted') rememberFrom(report, input.job.company);
      if (result.status === 'needs-you') yours = [...report.left.map((i) => i.q), ...report.pendingAi].find((q) => q.required);
      if (result.status === 'ready') readFirst = report.ai[0]?.q;
      return result;
    });
    if (yours) void pointTo(yours);
    else if (readFirst) void pointTo(readFirst, 'Read this before you submit');
    return out || { status: 'failed', filled: 0, written: 0, left: [], error: 'Hirivo has no profile to fill with yet' };
  } finally {
    clearInterval(awake);
  }
}

// Loaded on demand on sites outside the manifest, possibly more than once per page.
const already = window as unknown as { __hirivoFiller?: boolean };
if (!already.__hirivoFiller) {
  already.__hirivoFiller = true;
  observer.observe(document.documentElement, { childList: true, subtree: true });
  tick();
  if (window === window.top) followWork();
  for (const type of ['pointerdown', 'keydown', 'change', 'click', 'focusout']) document.addEventListener(type, onUser, true);
  // Someone typing here is finishing the form themselves: nothing may take the screen from them.
  for (const type of ['keydown', 'pointerdown']) document.addEventListener(type, (e) => e.isTrusted && (typedAt = Date.now()), { capture: true, passive: true });
  chrome.runtime.onMessage.addListener((request, _sender, sendResponse) => {
    if (request.action === 'FILLER_READY') {
      sendResponse({ ready: true });
      return false;
    }
    if (request.action === 'PAUSE_FILL') {
      stopped = true;
      return false;
    }
    if (request.action === 'USER_BUSY') {
      sendResponse({ busy: Date.now() - typedAt < 60_000 });
      return false;
    }
    if (request.action === 'AUTOPILOT_FILL') {
      automaticFill(Boolean(request.submit), Number(request.presses ?? 2)).then(sendResponse, (err) => sendResponse({ status: 'failed', filled: 0, written: 0, left: [], error: err?.message || String(err) }));
      return true;
    }
    if (request.action === 'EXECUTE_AUTOFILL') {
      fillThisPage(true).then(() => sendResponse({ success: true, filled: lastReport ? lastReport.profile.length + lastReport.ai.length : 0 }));
      return true;
    }
    return false;
  });
}
