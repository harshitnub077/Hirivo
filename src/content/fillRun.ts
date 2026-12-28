// Works through a whole application: every question on the page, the ones that appear because of an
// answer, every step of a multi-step form, and one correction round when the form refuses something.
// Talks to the rest of Hirivo only through `Helpers`, so it runs in tests without Chrome.
// Imported only by the content script; it must not import from src/services.
import { attachResume, coverLetterInput, putFile, resumeInput, SUCCESS_TEXT } from './formFill';
import {
  currentAnswer,
  decide,
  fillQuestion,
  findApplyControl,
  findNextButton,
  findQuestions,
  findSubmitButton,
  problemWith,
  profileField,
  readComboboxOptions,
  keepable,
  reformat,
  reusable,
  rootsIn,
  shown,
  type FillContext,
  type Question,
} from './formEngine';
import type { AskQuestion, AskRequest, AskResponse, FillProfile, ProfileField, SavedAnswer } from './profileTypes';

export type Item = { q: Question; note?: string };
export interface Report {
  profile: Item[];
  ai: Item[];
  left: Item[];
  pendingAi: Question[];
  resume?: 'attached' | 'missing';
  coverLetter?: 'attached' | 'missing';
  status?: string;
  now?: string; // the question being answered right now
  total?: number; // questions seen so far
  error?: string;
}
export const emptyReport = (): Report => ({ profile: [], ai: [], left: [], pendingAi: [] });

export interface JobPage {
  title: string;
  company: string;
  location: string;
  description: string;
}

export interface Helpers {
  ask(request: AskRequest): Promise<AskResponse | undefined>;
  resume(): Promise<File | undefined>;
  coverLetter(job: JobPage): Promise<File | undefined>;
  changed(report: Report): void;
  /** Lets the user follow along before each answer goes in. */
  show?(q: Question, value: string | string[], source: 'profile' | 'ai'): Promise<void>;
  /** The user pressed Pause: nothing more is filled or pressed. */
  stopped?(): boolean;
  /** Last look before Submit. False when the user stops it. */
  beforeSubmit?(report: Report): Promise<boolean>;
}

export interface FillInput {
  profile: FillProfile;
  ctx: FillContext;
  job: JobPage;
  helpers: Helpers;
}

export interface Outcome {
  status: 'submitted' | 'ready' | 'needs-you' | 'failed' | 'follow' | 'paused';
  filled: number;
  written: number;
  /** `once`: an answer the user can give one time and Hirivo can reuse on every form. */
  left: { label: string; note?: string; required: boolean; once?: boolean; kind?: string; options?: string[]; field?: ProfileField }[];
  needs?: string;
  url?: string; // where the application really is, with status 'follow'
  error?: string;
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const fileInputs = () => rootsIn().flatMap((r) => Array.from(r.querySelectorAll<HTMLInputElement>('input[type="file"]'))).filter((i) => !i.disabled);
const pageWords = () => (document.body.innerText ?? document.body.textContent ?? '').slice(0, 6000);

// ---------- reading the page around the form ----------

function firstText(selectors: string, max: number) {
  for (const sel of selectors.split(',')) {
    const el = document.querySelector<HTMLElement>(sel.trim());
    const t = el && !el.closest('form') ? (el.innerText || el.textContent || '').trim() : '';
    if (t) return t.slice(0, max);
  }
  return '';
}

/** The posting many sites publish for search engines on the same page: complete, and never cut off. */
function postingData(): { title?: string; company?: string; description?: string } {
  for (const s of Array.from(document.querySelectorAll('script[type="application/ld+json"]'))) {
    try {
      const data = JSON.parse(s.textContent || '');
      const node = [data, ...(Array.isArray(data) ? data : []), ...(data?.['@graph'] || [])].find((n) => [n?.['@type']].flat().includes('JobPosting'));
      if (!node) continue;
      const html = new DOMParser().parseFromString(String(node.description || '').replace(/<\/(p|li|h\d|div)>|<br\s*\/?>/gi, '\n'), 'text/html');
      return { title: node.title, company: node.hiringOrganization?.name, description: (html.body.textContent || '').replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim() };
    } catch {
      /* not valid JSON */
    }
  }
  return {};
}

export function readJobPage(): JobPage {
  const posting = postingData();
  const t = document.title.trim();
  let title = t.match(/^Job Application for (.+?) at /)?.[1] || t.match(/^(.+?) @ /)?.[1] || posting.title || '';
  let company = t.match(/ at ([^|–-]+?)\s*$/)?.[1] || t.match(/ @ ([^|–-]+?)\s*$/)?.[1] || posting.company || '';
  if (!company && / - /.test(t)) {
    // Lever: "Palantir Technologies - Administrative Business Partner"
    const [a, ...rest] = t.split(' - ');
    company = a;
    title ||= rest.join(' - ');
  }
  title ||= firstText('h1, h2', 160);
  const location = firstText('.job__location, .posting-categories .location, [class*="job-location"], [class*="location"]', 200);
  // The longest of the likely places: class names like "description" also sit on one-line summaries.
  const candidates = ['.job__description', '[class*="job-description"]', '[class*="jobDescription"]', '.posting-page', '[class*="description"]', 'main', 'article'].map((sel) => firstText(sel, 9000));
  const description = posting.description || candidates.reduce((a, b) => (b.length > a.length * 1.5 ? b : a), '');
  return { title: title.trim(), company: company.replace(/\s*(careers|jobs)$/i, '').trim(), location, description: description.slice(0, 9000) };
}

// ---------- filling ----------

const key = (q: Question) => q.label.toLowerCase();
const forget = (report: Report, q: Question) => {
  report.left = report.left.filter((i) => key(i.q) !== key(q));
  report.pendingAi = report.pendingAi.filter((p) => key(p) !== key(q));
};

/** Answers one question, with the user watching if the page is on screen. */
async function put(q: Question, value: string | string[], source: 'profile' | 'ai', report: Report, input: FillInput): Promise<boolean> {
  report.now = q.label;
  input.helpers.changed(report);
  await input.helpers.show?.(q, value, source);
  const ok = await fillQuestion(q, value, source);
  report.now = undefined;
  return ok;
}

/** Answers every question the profile settles, looking again after each round for ones that only appeared because of an answer. */
async function answerFromProfile(report: Report, input: FillInput, seen: WeakSet<Element>) {
  for (let round = 0; round < 6; round++) {
    const fresh = findQuestions().filter((q) => !seen.has(q.els[0]));
    if (!fresh.length) return;
    report.total = report.profile.length + report.ai.length + report.left.length + report.pendingAi.length + fresh.length;
    for (const q of fresh) {
      if (input.helpers.stopped?.()) return;
      seen.add(q.els[0]);
      if (!q.els[0].isConnected) continue; // an earlier answer replaced it; the next round sees the new one
      if ((q.kind === 'combobox' || q.kind === 'listbox') && !q.answered) q.options = await readComboboxOptions(q);
      const d = decide(q, input.profile, input.ctx);
      forget(report, q);
      if ('fill' in d) {
        if (await put(q, d.fill, 'profile', report, input)) report.profile.push({ q });
        else report.left.push({ q, note: `Pick this one yourself: “${[d.fill].flat().join(', ')}” matches none, or several, of its options.` });
      } else if ('leave' in d) {
        if (d.leave !== 'Already filled') report.left.push({ q, note: d.leave });
      } else report.pendingAi.push(q);
    }
    await pause(200);
  }
}

const toAsk = (q: Question): AskQuestion => ({ id: q.id, kind: q.kind, label: q.label, options: q.options, maxLength: q.maxLength, hint: q.hint });
const isEmpty = (a: string | string[] | null | undefined) => a === null || a === undefined || a.length === 0;

/** Has the open questions answered from the resume, and fills them in. */
export async function writeAnswers(report: Report, input: FillInput) {
  const pending = report.pendingAi;
  if (!pending.length) return;
  report.status = `Writing ${pending.length} answer${pending.length === 1 ? '' : 's'} from your resume…`;
  report.error = undefined;
  input.helpers.changed(report);
  try {
    const { title, company, description } = input.job;
    const res = await input.helpers.ask({ job: { title, company, url: location.href, description }, questions: pending.map(toAsk) });
    if (!res || res.error) {
      report.error = res?.error || 'Hirivo could not reach your AI key. Try again.';
      return;
    }
    report.pendingAi = [];
    report.status = undefined;
    for (const q of pending) {
      if (input.helpers.stopped?.()) {
        report.pendingAi.push(q);
        continue;
      }
      const a = res.answers[q.id];
      if (isEmpty(a)) report.left.push({ q, note: "Your resume doesn't answer this one, so it's yours." });
      else if (await put(q, a!, 'ai', report, input)) report.ai.push({ q, note: typeof a === 'string' && a.length > 60 ? `${a.slice(0, 80)}…` : [a].flat().join(', ') });
      else report.left.push({ q, note: 'Hirivo’s answer didn’t match the options.' });
    }
  } finally {
    report.status = undefined;
    input.helpers.changed(report);
  }
}

async function attachFiles(report: Report, input: FillInput, withAi: boolean) {
  const inputs = fileInputs();
  if (!inputs.length) return;
  const cover = coverLetterInput(inputs);
  if (report.resume !== 'attached') {
    const file = await input.helpers.resume();
    if (!file) report.resume = 'missing';
    else if (resumeInput(inputs.filter((i) => i !== cover))?.files?.length || attachResume(file, inputs.filter((i) => i !== cover))) report.resume = 'attached';
  }
  if (cover && report.coverLetter !== 'attached') {
    const file = withAi ? await input.helpers.coverLetter(input.job) : undefined;
    if (file) putFile(cover, file);
    report.coverLetter = file ? 'attached' : 'missing';
  }
}

/** Fills everything on the page as it is now. */
export async function fillPage(report: Report, input: FillInput, { withAi, seen = new WeakSet<Element>() }: { withAi: boolean; seen?: WeakSet<Element> }) {
  await answerFromProfile(report, input, seen);
  if (input.helpers.stopped?.()) return;
  report.status = 'Attaching your resume…';
  input.helpers.changed(report);
  await attachFiles(report, input, withAi);
  report.status = undefined;
  input.helpers.changed(report);
  // Written answers can open more questions too ("Yes, I've used Kafka" → "For how long?").
  for (let round = 0; withAi && report.pendingAi.length && round < 3 && !input.helpers.stopped?.(); round++) {
    await writeAnswers(report, input);
    if (report.error) return;
    await answerFromProfile(report, input, seen);
  }
}

/** Puts right what the form refused: first by shape (phone, link, length), then by asking again with the form's own words. */
async function fixProblems(report: Report, input: FillInput): Promise<number> {
  const again: { q: Question; problem: string; previous?: string }[] = [];
  let fixed = 0;
  for (const q of findQuestions()) {
    const problem = problemWith(q) || (q.required && !q.answered ? 'This question is required' : undefined);
    if (!problem) continue;
    if ((q.kind === 'combobox' || q.kind === 'listbox') && !q.answered) q.options = await readComboboxOptions(q);
    const now = currentAnswer(q);
    const shaped = typeof now === 'string' && (q.kind === 'text' || q.kind === 'textarea') ? reformat(q, now, problem) : undefined;
    if (shaped) {
      if (await fillQuestion(q, shaped, 'profile')) fixed++;
      continue;
    }
    const d = decide({ ...q, answered: false }, input.profile, input.ctx);
    if ('ask' in d) again.push({ q, problem, previous: [now].flat().filter(Boolean).join(', ') || undefined });
    else if ('fill' in d && now === undefined && (await fillQuestion(q, d.fill, 'profile'))) fixed++;
  }
  if (again.length) {
    const { title, company, description } = input.job;
    const res = await input.helpers.ask({ job: { title, company, url: location.href, description }, questions: again.map(({ q, problem, previous }) => ({ ...toAsk(q), problem, previous })) });
    for (const { q } of again) {
      const a = res?.answers[q.id];
      if (isEmpty(a) || !(await fillQuestion(q, a!, 'ai'))) continue;
      fixed++;
      forget(report, q);
      if (!report.ai.some((i) => key(i.q) === key(q))) report.ai.push({ q });
    }
  }
  return fixed;
}

// ---------- a whole application, start to finish ----------

const captchaShowing = () =>
  Array.from(document.querySelectorAll<HTMLElement>('iframe[src*="recaptcha/api2/bframe"], iframe[src*="hcaptcha.com"], iframe[src*="challenges.cloudflare.com"], iframe[title*="challenge" i]')).some((el) => {
    const r = el.getBoundingClientRect();
    return r.width > 40 && r.height > 40 && getComputedStyle(el).visibility !== 'hidden';
  });

function pageErrors(): string {
  const errs = rootsIn()
    .flatMap((r) => Array.from(r.querySelectorAll('[role="alert"], [class*="error"]:not(input), [aria-live="assertive"]')))
    .filter(shown)
    .map((e) => (e.textContent || '').trim())
    .filter((t) => t && t.length < 200);
  return Array.from(new Set(errs)).slice(0, 3).join(' ');
}

const problems = () => findQuestions().flatMap((q) => (problemWith(q) ? [q.label] : []));
/** A real application form, not a newsletter box or a search filter on a job page. */
const formReady = () => fileInputs().length > 0 || findQuestions().filter((q) => q.kind !== 'checkbox').length >= 3;
const succeeded = () => SUCCESS_TEXT.test(pageWords()) && !formReady();
const stepKey = () => findQuestions().filter((q) => shown(q.els[0])).map(key).join('|') + (document.querySelector('[aria-current="step"], h1, h2')?.textContent || '');

const ATS_FRAME = 'iframe[src*="greenhouse.io/embed/job_app"], iframe[src*="jobs.lever.co"], iframe[src*="jobs.ashbyhq.com"], iframe[src*="apply.workable.com"], iframe[src*="recruitee.com"], iframe[src*="teamtailor.com"], iframe[src*="personio."]';

/** Gets from a job page to its form: a form in another site's frame, a link, or a button that opens it. */
async function reachForm(): Promise<Outcome | undefined> {
  const none = { filled: 0, written: 0, left: [] };
  for (let i = 0; i < 10 && !formReady(); i++) {
    if (document.querySelector(ATS_FRAME)) break;
    await pause(400);
  }
  if (formReady()) return undefined;
  const frame = document.querySelector<HTMLIFrameElement>(ATS_FRAME);
  if (frame) return { ...none, status: 'follow', url: frame.src };
  const control = findApplyControl();
  const href = (control as HTMLAnchorElement | undefined)?.href;
  if (href && /^https:/.test(href) && href.split('#')[0] !== location.href.split('#')[0]) return { ...none, status: 'follow', url: href };
  if (control) {
    control.click();
    // Teamtailor loads its form when it scrolls into view, which never happens in a background tab.
    document.querySelectorAll('turbo-frame[loading="lazy"][src*="/applications/"]').forEach((f) => f.setAttribute('loading', 'eager'));
    for (let i = 0; i < 20 && !formReady(); i++) await pause(400);
    if (formReady()) return undefined;
  }
  const signIn = rootsIn().some((r) => r.querySelector('input[type="password"]'));
  return { ...none, status: 'needs-you', needs: signIn ? 'Sign in or create an account on their site, then press Fill with Hirivo' : 'Apply on the company site' };
}

export interface ApplyOptions {
  submit: boolean;
  presses: number; // how many times Submit may still be pressed
  pressing?: () => Promise<boolean>; // asked before each press: counts it, so a page reload can't lead to a third, and says no after Pause
  report: Report;
  maxMs?: number;
  approved?: boolean; // the user read the page and pressed Submit on the card: send it as it stands
}

/** Gives a file that was just attached up to 30 seconds to reach the form. */
async function stillUploading(): Promise<boolean> {
  const busy = () => /uploading\b/i.test(pageWords()) || !findSubmitButton();
  for (let i = 0; i < 60 && busy(); i++) await pause(500);
  return /uploading\b/i.test(pageWords());
}

export async function applyThrough(input: FillInput, { submit, presses, pressing, report, maxMs = 230_000, approved }: ApplyOptions): Promise<Outcome> {
  const started = Date.now();
  let before = 0; // answers on the steps already behind us
  if (succeeded()) return { status: 'submitted', filled: 0, written: 0, left: [] };
  const elsewhere = await reachForm();
  if (elsewhere) return elsewhere;

  const open = (q: Question, note?: string): Outcome['left'][number] => ({ label: q.label, note, required: Boolean(q.required), once: reusable(q.label, input.job.company), kind: q.kind, options: q.options.slice(0, 60), field: q.field });
  const outcome = (status: Outcome['status'], needs?: string): Outcome => {
    const left: Outcome['left'] = report.left.map((i) => open(i.q, i.note));
    // Never sent without the resume, even when the form would allow it.
    const inputs = fileInputs();
    const box = report.resume === 'attached' ? undefined : resumeInput(inputs.filter((f) => f !== coverLetterInput(inputs)));
    if (box && !box.files?.length) left.push({ label: 'Resume', note: report.resume === 'missing' ? 'Upload your resume in Hirivo' : 'Hirivo couldn’t attach your resume here; add it yourself', required: true });
    return { status, needs, filled: before + findQuestions().filter((q) => q.answered).length, written: report.ai.length, left };
  };
  const blocked = (): Outcome | undefined => {
    const o = outcome('needs-you');
    const required = [...o.left.filter((l) => l.required), ...report.pendingAi.filter((q) => q.required).map((q) => open(q, report.error))];
    if (!required.length) return undefined;
    const consent = required.some((l) => /accept this yourself/i.test(l.note || ''));
    return { ...o, left: [...required, ...o.left.filter((l) => !l.required)], needs: consent ? 'Tick the consent box (only you can agree to it), then press Submit' : `Answer ${required.length} required question${required.length === 1 ? '' : 's'}, then press Submit` };
  };

  const seen = new WeakSet<Element>();
  for (let step = 0; step < 12; step++) {
    // Approved as it stands: nothing on this step is rewritten after the user has read it.
    await fillPage(report, input, { withAi: !approved || step > 0, seen });
    if (input.helpers.stopped?.()) return outcome('paused');
    const stop = blocked();
    if (stop) return stop;
    if (approved && step > 0) return outcome('ready'); // a new step they haven't seen yet
    if (Date.now() - started > maxMs) return outcome('needs-you', 'Finish the form');

    const send = findSubmitButton();
    const next = findNextButton();
    // A job page can keep its own "Apply" button on screen while the form still has steps to go.
    if (next && (!send || /^apply/i.test((send.textContent || '').trim()))) {
      const from = stepKey();
      const answered = findQuestions().filter((q) => q.answered).length;
      next.click();
      let moved = false;
      for (let round = 0; round < 2 && !moved; round++) {
        for (let i = 0; i < 20 && !moved; i++) {
          await pause(400);
          moved = stepKey() !== from && !problems().length;
          if (!moved && i > 3 && problems().length) break;
        }
        if (!moved && round === 0) {
          if (!(await fixProblems(report, input))) break;
          (findNextButton() || next).click();
        }
      }
      if (!moved) return outcome('needs-you', pageErrors() ? `The form says: ${pageErrors()}` : 'Continue the form from this step');
      before += answered;
      continue;
    }
    if (!submit) return outcome('ready');
    if (await stillUploading()) return outcome('needs-you', 'Wait for the upload to finish, then press Submit');
    const button = findSubmitButton();
    if (!button) return outcome('needs-you', 'Press Submit');
    if (presses <= 0) return outcome('needs-you', 'Check the form and press Submit');

    if (input.helpers.beforeSubmit && !(await input.helpers.beforeSubmit(report))) return outcome('paused');
    if (pressing && !(await pressing())) return outcome('paused');
    presses--;
    const counted = outcome('submitted');
    const url = location.href;
    button.click();
    let refused: string[] = [];
    for (let i = 0; i < 40; i++) {
      await pause(500);
      if (SUCCESS_TEXT.test(pageWords()) || (location.href !== url && /confirm|thank|success|submitted/i.test(location.href))) return counted;
      if (captchaShowing()) return outcome('needs-you', 'Solve the CAPTCHA, then press Submit');
      refused = i >= 3 ? problems() : [];
      if (refused.length) break;
    }
    // Pressed again only when the form named a question it didn't accept and that question was changed.
    if (refused.length && presses > 0 && (await fixProblems(report, input))) continue;
    const said = pageErrors();
    return outcome('needs-you', said ? `The form says: ${said}` : refused.length ? `Fix: ${refused.slice(0, 3).join('; ')}` : 'Check the form and press Submit');
  }
  return outcome('needs-you', 'Finish the form');
}

// ---------- learning from what the user types ----------

/** What every question held when Hirivo was done with the page: anything different later is the user's. */
export const answersNow = () => new Map(findQuestions().map((q) => [key(q), currentAnswer(q)]));

const same = (a: string | string[] | undefined, b: string | string[] | undefined) => [a ?? ''].flat().join('|').trim() === [b ?? ''].flat().join('|').trim();
const PROSE_MIN = 80;

/**
 * What to keep from this form: every question the user answered or changed themselves. Personal
 * questions, agreements and ID numbers never are; a text about one company is kept only as an
 * example of how they write.
 */
export function answersToRemember(report: Report, company: string, touched: (q: Question) => boolean, before: Map<string, string | string[] | undefined>): SavedAnswer[] {
  const known = new Map([...report.profile, ...report.ai, ...report.left].map((i) => [key(i.q), i.q]));
  const filled = new Set([...report.profile, ...report.ai].map((i) => key(i.q)));
  return findQuestions().flatMap((q): SavedAnswer[] => {
    if (!touched(q)) return [];
    const was = known.get(key(q));
    const value = currentAnswer({ ...q, options: q.options.length ? q.options : was?.options || [] });
    if (!value?.length || same(value, before.get(key(q)))) return [];
    const length = [value].flat().join('').length;
    if (length > 3000 || !keepable(q.label)) return [];
    const long = q.kind === 'textarea' && length >= PROSE_MIN;
    if (!reusable(q.label, company)) return long ? [{ label: q.label, value, example: company || 'one company' }] : [];
    return [{ label: q.label, value, ...(filled.has(key(q)) ? { corrected: true } : {}), ...(typeof value === 'string' && q.kind !== 'textarea' && profileField(q) ? { field: profileField(q) } : {}) }];
  });
}
