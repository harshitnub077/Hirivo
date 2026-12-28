// The card Hirivo shows on an application page: what it is doing right now while it works, and
// afterwards what was filled, what to read and what is left. Drawn in its own shadow root, so the
// site's styles can't touch it and it can't touch theirs.
import type { Item, Report } from './fillRun';

/** Where Automation has got to with this job, as the background worker tells it. */
export interface Work {
  title: string;
  company: string;
  status: 'queued' | 'working' | 'needs-you' | 'done' | 'skipped' | 'failed';
  stage?: string;
  steps: { text: string; tone: string }[];
  emailed: number;
  submits: boolean; // Hirivo presses Submit itself
  next?: { company: string; startsAt?: number };
}

export interface CardState {
  report?: Report;
  work?: Work; // only on a tab Automation is working in
  filling?: boolean;
  sendingIn?: number; // seconds until Submit is pressed
  sending?: boolean; // the user said yes, and it is going out
  outcome?: 'submitted' | 'paused' | 'needs-you' | 'ready' | 'failed' | 'declined';
  goes?: 'out' | 'on'; // whether the form's own button submits it or leads to another step
  needs?: string;
}

export interface CardActions {
  write(): void;
  again(): void;
  pause(): void;
  submit(): void;
  decline(): void;
  closed(): void;
}

const CSS = `
:host { all: initial; }
* { box-sizing: border-box; }
.card { position: fixed; right: 20px; top: 20px; width: 332px; max-height: calc(100vh - 120px); display: flex; flex-direction: column; z-index: 2147483647;
  background: #111214; color: #ededef; border: 1px solid #2d2e35; border-radius: 14px; box-shadow: 0 12px 32px -12px rgba(0,0,0,.75);
  font: 13px/1.45 Inter, system-ui, -apple-system, "Segoe UI", sans-serif; overflow: hidden; }
.head { display: flex; align-items: center; gap: 8px; padding: 12px 10px 12px 14px; }
.brand { font-weight: 600; letter-spacing: -.01em; }
.brand b { color: #4bc994; }
.head .sum { margin-left: auto; color: #b6b7bd; font-variant-numeric: tabular-nums; }
.x { background: none; border: 0; color: #a0a1a9; width: 28px; height: 28px; border-radius: 6px; font: 18px/1 system-ui, sans-serif; cursor: pointer; }
.x:hover { background: #1f2024; color: #ededef; }
button:focus-visible { outline: 2px solid #4bc994; outline-offset: 2px; }
.bar { height: 3px; background: #24252a; }
.bar i { display: block; height: 100%; background: #4bc994; transition: width .25s ease; }
.card.min .body, .card.min .foot { display: none; }
.body { overflow: auto; padding: 12px 14px; }
.job { margin: 0 0 10px; font-size: 14px; font-weight: 600; }
.job span { display: block; color: #a0a1a9; font-size: 13px; font-weight: 400; }
.steps { list-style: none; margin: 0; padding: 0; }
.steps li { display: grid; grid-template-columns: 18px 1fr; gap: 8px; padding: 4px 0; color: #a0a1a9; }
.steps li.now, .steps li.done, .steps li.stop { color: #ededef; }
.steps ~ .err, .steps ~ h4 { margin-top: 14px; }
.steps small { display: block; color: #a0a1a9; font-size: 12px; overflow-wrap: anywhere; }
.steps i { width: 16px; height: 16px; margin-top: 1px; border-radius: 50%; border: 1.5px solid #4a4b53; display: grid; place-items: center; }
.steps li.done i { border-color: #4bc994; background: #4bc994; }
.steps li.done i::after { content: ""; width: 7px; height: 4px; border: solid #04140c; border-width: 0 0 1.8px 1.8px; transform: translateY(-1px) rotate(-45deg); }
.steps li.now i { border-color: #4bc994; border-right-color: transparent; animation: spin .9s linear infinite; }
.steps li.stop i { border-color: #efb44f; background: #efb44f; animation: none; }
@keyframes spin { to { transform: rotate(1turn); } }
@media (prefers-reduced-motion: reduce) { .steps li.now i { animation: none; } .bar i { transition: none; } }
h4 { margin: 14px 0 4px; font-size: 13px; font-weight: 600; color: #ededef; display: flex; align-items: center; gap: 7px; }
.body > h4:first-child { margin-top: 0; }
h4 i { width: 7px; height: 7px; border-radius: 50%; }
h4 span { color: #a0a1a9; font-weight: 400; }
ul.items { list-style: none; margin: 0; padding: 0; }
.items button { display: block; width: calc(100% + 16px); margin: 0 -8px; padding: 6px 8px; border: 0; border-radius: 6px; background: none; color: #ededef; font: inherit; text-align: left; cursor: pointer; }
.items button:hover { background: #1b1c20; }
.items .q { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.why { display: block; color: #a0a1a9; font-size: 12px; margin: 0; }
.status { color: #efb44f; margin: 0 0 8px; }
.err { color: #f58b7e; margin: 0 0 8px; }
.foot { padding: 11px 14px 13px; border-top: 1px solid #24252a; display: flex; flex-direction: column; gap: 9px; }
.foot p { margin: 0; color: #a0a1a9; font-size: 12px; }
.foot p b { color: #ededef; font-weight: 600; }
.btn { border: 1px solid #3a3b43; border-radius: 8px; padding: 8px 12px; background: none; color: #ededef; font: 600 13px/1.2 Inter, system-ui, sans-serif; cursor: pointer; }
.btn:hover { background: #1b1c20; }
.btn.primary { background: #4bc994; border-color: #4bc994; color: #04140c; }
.row { display: flex; gap: 8px; }
.row .primary { flex: 1; }
.btn[disabled] { opacity: .6; cursor: default; }
.link { align-self: flex-start; background: none; border: 0; padding: 0; color: #a0a1a9; font: 12px Inter, system-ui, sans-serif; cursor: pointer; text-decoration: underline; text-underline-offset: 2px; }
`;

let host: HTMLElement | null = null;
let minimised = false;
let last: { state: CardState; actions: CardActions } | undefined;

export const cardShown = () => host !== null;

function el(tag: string, cls = '', text?: string) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
const button = (cls: string, text: string, onclick: () => void) => {
  const b = el('button', cls, text) as HTMLButtonElement;
  b.type = 'button';
  b.onclick = onclick;
  return b;
};

export function closeCard() {
  host?.remove();
  host = null;
}

type StepState = 'done' | 'now' | 'todo' | 'stop';

/** The four things that happen to every application, and which one it is at. */
function stepsOf({ report, work, filling, sendingIn, sending, outcome, needs }: CardState): { name: string; state: StepState; note?: string }[] {
  const stage = work?.stage || '';
  const at = outcome === 'submitted' || work?.status === 'done' ? 4 : sending || outcome === 'ready' || outcome === 'declined' ? 3 : outcome && (report || outcome !== 'paused') ? 2 : sendingIn !== undefined ? 3 : filling || /^filling/i.test(stage) ? 2 : /check|people|email/i.test(stage) ? 1 : 0;
  const said = (re: RegExp) => [...(work?.steps || [])].reverse().find((s) => re.test(s.text))?.text;
  const stopped = Boolean(!sending && outcome && outcome !== 'submitted');
  const state = (i: number): StepState => (at > i ? 'done' : at === i ? (stopped ? 'stop' : 'now') : 'todo');
  const done = report ? report.profile.length + report.ai.length : 0;
  return [
    { name: 'Read the job', state: state(0) },
    { name: 'Check the company', state: state(1), note: at > 1 ? said(/^Company (site|website)/) : undefined },
    { name: 'Fill in the application', state: state(2), note: at === 2 && outcome ? (outcome === 'paused' ? 'Paused.' : needs) : at === 2 ? report?.status || (report?.now ? `Now: ${report.now.length > 80 ? `${report.now.slice(0, 78)}…` : report.now}` : 'Reading the form…') : at > 2 && done ? `${done} answers` : undefined },
    { name: at === 4 ? 'Submitted' : work?.submits ? 'Submit' : 'Submit, when you say so', state: state(3), note: sending ? 'Sending…' : sendingIn !== undefined ? `Sending in ${sendingIn}…` : outcome === 'declined' ? 'You chose not to.' : outcome === 'ready' ? 'Waiting for you.' : undefined },
  ];
}

function section(body: HTMLElement, title: string, color: string, items: Item[], collapsed = false) {
  if (!items.length) return;
  const h = el('h4');
  const dot = el('i');
  dot.style.background = color;
  h.append(dot, title, el('span', '', String(items.length)));
  body.appendChild(h);
  const ul = el('ul', 'items');
  for (const item of collapsed ? items.slice(0, 4) : items) {
    const target = item.q.els?.[0];
    const b = button('', '', () => {
      target?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'center' });
      target?.focus?.({ preventScroll: true });
    });
    b.append(el('span', 'q', item.q.label || 'Untitled question'));
    if (item.note) b.append(el('span', 'why', item.note));
    const li = el('li');
    li.append(b);
    ul.append(li);
  }
  body.appendChild(ul);
  if (collapsed && items.length > 4) body.appendChild(el('p', 'why', `and ${items.length - 4} more`));
}

export function drawCard(state: CardState, actions: CardActions) {
  last = { state, actions };
  const { report, work, filling, sendingIn, outcome } = state;
  if (!host) {
    host = document.createElement('div');
    host.id = 'hirivo-fill-report';
    host.attachShadow({ mode: 'open' });
  }
  // Some sites redraw the whole page once they load, and take the card with it.
  if (!host.isConnected) document.documentElement.appendChild(host);
  const root = host.shadowRoot!;
  const scrolled = root.querySelector('.body')?.scrollTop || 0;
  root.innerHTML = '';
  const style = document.createElement('style');
  style.textContent = CSS;

  const done = report ? report.profile.length + report.ai.length : 0;
  const total = report ? Math.max(done + report.left.length + report.pendingAi.length, report.total || 0) : 0;
  const busy = Boolean(filling || (work?.status === 'working' && !outcome));
  const card = el('section', minimised ? 'card min' : 'card');
  card.setAttribute('aria-label', 'Hirivo');
  const head = el('div', 'head');
  const brand = el('span', 'brand');
  brand.innerHTML = '<b>h</b>irivo';
  const min = button('x', minimised ? '▾' : '–', () => {
    minimised = !minimised;
    if (last) drawCard(last.state, last.actions);
  });
  min.setAttribute('aria-label', minimised ? 'Show details' : 'Minimise');
  const x = button('x', '×', () => {
    closeCard();
    actions.closed();
  });
  x.setAttribute('aria-label', 'Close');
  // Top right, so it never covers the Submit button; minimise it to see the form underneath.
  head.append(brand, el('span', 'sum', total ? `${done} of ${total} filled` : busy ? 'Working' : ''), min, x);
  card.append(head);
  const bar = el('div', 'bar');
  const fill = el('i');
  fill.style.width = `${outcome === 'submitted' ? 100 : total ? Math.round((done / total) * 100) : 0}%`;
  bar.append(fill);
  card.append(bar);

  const body = el('div', 'body');
  if (work) {
    const job = el('p', 'job', work.company);
    job.append(el('span', '', work.title));
    const ol = el('ol', 'steps');
    for (const s of stepsOf(state)) {
      const li = el('li', s.state);
      if (s.state === 'now') li.setAttribute('aria-current', 'step');
      const words = el('span', '', s.name);
      if (s.note) words.append(el('small', '', s.note));
      li.append(el('i'), words);
      ol.append(li);
    }
    body.append(job, ol);
  } else if (filling || report?.status) body.append(el('p', 'status', report?.status || (report?.now ? `Filling: ${report.now}` : 'Reading the form…')));
  if (report?.error) body.append(el('p', 'err', report.error));
  if (report && !busy && outcome !== 'submitted' && outcome !== 'declined') {
    section(body, 'Left for you', '#f37868', [
      ...report.left,
      ...(outcome ? report.pendingAi.map((q) => ({ q, note: q.required ? 'Needs an answer' : 'Optional' })) : []),
      ...(report.resume === 'missing' ? [{ q: { label: 'Resume' } as Item['q'], note: 'Upload your resume in Hirivo to attach it here.' }] : []),
      ...(report.coverLetter === 'missing' ? [{ q: { label: 'Cover letter file' } as Item['q'], note: 'Write one in Hirivo, on the job’s Answers tab.' }] : []),
    ]);
    section(body, 'Written from your resume: read these', '#efb44f', report.ai);
    section(body, 'Filled from your profile', '#4bc994', report.profile, true);
  }
  card.append(body);

  const foot = el('div', 'foot');
  if (busy && work) {
    if (sendingIn !== undefined) foot.append(el('p', '', 'Hirivo is about to submit this. Pause to check it yourself first.'));
    foot.append(button('btn', sendingIn !== undefined ? 'Pause, don’t submit' : 'Pause', actions.pause));
  } else if (outcome === 'submitted' || work?.status === 'done') {
    const wait = work?.next?.startsAt ? Math.max(0, Math.ceil((work.next.startsAt - Date.now()) / 60_000)) : 0;
    foot.append(el('p', '', work?.next ? `Next: ${work.next.company}${wait ? `, in about ${wait} ${wait === 1 ? 'minute' : 'minutes'}` : ''}. It opens in this tab.` : 'Sent. It is saved in Hirivo → Tracker.'));
  } else if (outcome === 'declined') {
    foot.append(el('p', '', 'Not submitted. Hirivo won’t apply to this one.'), button('link', 'Submit it after all', actions.submit));
  } else if (!busy && (outcome === 'ready' || outcome === 'needs-you') && report) {
    const on = state.goes === 'on';
    const required = report.left.filter((i) => i.q.required).length + report.pendingAi.filter((q) => q.required).length;
    const p = el('p');
    p.append(el('b', '', outcome === 'ready' ? (on ? 'This step is filled.' : 'Ready to submit.') : 'Almost ready.'), ` ${outcome === 'ready' ? (report.ai.length ? `Read the ${report.ai.length === 1 ? 'answer' : `${report.ai.length} answers`} written for you and change anything you like. Nothing has been sent.` : 'Check it over. Nothing has been sent.') : `${required ? `Answer what is left on the page, then press ${on ? 'Continue' : 'Submit'} here.` : 'Do that on the page first.'} Hirivo remembers your answers for next time.`}`);
    const row = el('div', 'row');
    row.append(button('btn primary', on ? 'Continue' : 'Submit application', actions.submit), button('btn', 'Don’t submit', actions.decline));
    foot.append(p, row);
    if (report.pendingAi.length) foot.append(button('link', `Write ${report.pendingAi.length} more ${report.pendingAi.length === 1 ? 'answer' : 'answers'} from my resume`, actions.write));
  } else if (outcome === 'paused') {
    foot.append(el('p', '', 'Paused before anything was submitted. Finish it yourself here, or press Start in Hirivo and it goes on.'));
  } else if (!busy && report) {
    if (report.pendingAi.length) foot.append(button('btn primary', `Write ${report.pendingAi.length} ${report.pendingAi.length === 1 ? 'answer' : 'answers'} from my resume`, actions.write));
    foot.append(el('p', '', 'Nothing has been submitted. Check every answer, then press Submit yourself.'), button('link', 'Fill this page again', actions.again));
  }
  if (foot.childNodes.length) card.append(foot);
  root.append(style, card);
  body.scrollTop = scrolled;
}
