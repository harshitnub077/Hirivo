// Lets the user watch a form being filled: each question scrolls into view, gets a ring that says
// where its answer comes from, and text is typed out. Only when the page is on screen: in a hidden
// tab nobody is watching, and every pause would last a second or more. Changes nothing itself; the
// engine still sets each final value.
import { setTyping, type Question } from './formEngine';

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
export const onScreen = () => document.visibilityState === 'visible';

const RING_CSS = `
:host { all: initial; }
.ring { position: fixed; z-index: 2147483646; pointer-events: none; border: 2px solid #4bc994; border-radius: 10px; box-shadow: 0 0 0 4px rgba(75,201,148,.18); opacity: 0; transition: opacity .15s ease; }
.ring.on { opacity: 1; }
.ring.ai { border-color: #efb44f; box-shadow: 0 0 0 4px rgba(239,180,79,.2); }
.tag { position: absolute; left: -2px; bottom: calc(100% + 6px); white-space: nowrap; padding: 3px 9px; border-radius: 6px; background: #111214; color: #ededef; font: 500 12px/1.4 Inter, system-ui, -apple-system, "Segoe UI", sans-serif; }
@media (prefers-reduced-motion: reduce) { .ring { transition: none; } }
`;

let host: HTMLElement | null = null;
let ring: HTMLElement;
let tag: HTMLElement;
let target: HTMLElement | null = null;

function place() {
  if (!target?.isConnected || !host) return;
  const r = target.getBoundingClientRect();
  // A field in a frame is measured from the frame's corner.
  const frame = (target.ownerDocument.defaultView?.frameElement as HTMLElement | null)?.getBoundingClientRect();
  const [x, y] = [r.left + (frame?.left || 0), r.top + (frame?.top || 0)];
  Object.assign(ring.style, { left: `${x - 6}px`, top: `${y - 6}px`, width: `${r.width + 8}px`, height: `${r.height + 8}px` });
}

export function clearRing() {
  host?.remove();
  host = null;
  target = null;
}

function point(el: HTMLElement, words: string, ai: boolean) {
  if (!host) {
    host = document.createElement('div');
    host.id = 'hirivo-ring';
    const root = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = RING_CSS;
    ring = document.createElement('div');
    tag = document.createElement('span');
    tag.className = 'tag';
    ring.append(tag);
    root.append(style, ring);
    addEventListener('scroll', place, { capture: true, passive: true });
    addEventListener('resize', place, { passive: true });
  }
  if (!host.isConnected) document.documentElement.appendChild(host);
  target = el;
  tag.textContent = words;
  ring.className = `ring on${ai ? ' ai' : ''}`;
  place();
}

/** The part of the page that stands for the question: a small radio button alone would be easy to miss. */
function boxFor(q: Question): HTMLElement {
  const el = q.els[0];
  if (q.els.length > 1) {
    let node: HTMLElement | null = el.parentElement;
    for (let i = 0; node && i < 6; i++, node = node.parentElement) if (q.els.every((e) => node!.contains(e))) return node;
  }
  return (el.closest('[class*="select__control"]') as HTMLElement) || (/^(checkbox|radio)$/.test((el as HTMLInputElement).type) ? el.closest('label') || el.parentElement : null) || el;
}

/** Slow enough to follow, and quicker on long forms so the whole thing still takes about a minute. */
export function makeShow(started = Date.now()) {
  return async (q: Question, value: string | string[], source: 'profile' | 'ai') => {
    if (!onScreen()) return clearRing();
    const late = Date.now() - started;
    const pace = late > 90_000 ? 0.15 : late > 45_000 ? 0.5 : 1;
    const box = boxFor(q);
    const r = box.getBoundingClientRect();
    if (r.top < 90 || r.bottom > innerHeight - 90) {
      box.scrollIntoView({ block: 'center', behavior: calm() || pace < 0.5 ? 'instant' : 'smooth' });
      // Until the scroll has settled, so the ring lands on the field and not where it was.
      for (let i = 0, y = NaN; i < 14 && y !== box.getBoundingClientRect().top; i++) {
        y = box.getBoundingClientRect().top;
        await pause(60);
      }
    }
    point(box, source === 'ai' ? 'Written from your resume' : 'From your profile', source === 'ai');
    await pause(180 * pace);
    const el = q.els[0] as HTMLInputElement | HTMLTextAreaElement;
    const text = [value].flat().join(', ');
    // Only plain text: phone, number and date boxes reformat themselves while being typed in.
    if (!calm() && (q.kind === 'textarea' || q.kind === 'text') && /^(text|textarea|email|url|search|)$/.test(q.inputType) && text.length > 1) {
      const ms = Math.min(text.length * 22, 1400) * pace;
      const steps = Math.max(1, Math.min(text.length, Math.round(ms / 33)));
      for (let i = 1; i < steps && onScreen() && el.isConnected; i++) {
        setTyping(el, text.slice(0, Math.ceil((text.length * i) / steps)));
        await pause(33);
      }
    } else await pause(160 * pace);
  };
}

/** Afterwards: the first question left for the user, in view and marked, so they can start right there. */
export async function pointTo(q: Question | undefined, tag = 'This one is yours') {
  const box = q?.els[0]?.isConnected ? boxFor(q) : undefined;
  if (!box || !onScreen()) return clearRing();
  box.scrollIntoView({ block: 'center', behavior: calm() ? 'instant' : 'smooth' });
  await pause(500);
  point(box, tag, true);
  setTimeout(clearRing, 4000);
}
