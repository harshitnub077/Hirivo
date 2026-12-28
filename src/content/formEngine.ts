// The application-form engine. Reads any form as a list of questions (text, long text, rich text,
// select, React and ARIA dropdowns, typeahead, radio and checkbox groups, Yes/No buttons), wherever
// they are on the page: shadow DOM and same-site frames included. Answers the ones the user's saved
// profile settles for certain, and fills each widget the way a person would.
//
// Hard limits, whatever the user saved:
// - never presses Submit itself;
// - never accepts an agreement, except the two routine ones (privacy notice, "my answers are true")
//   when the user gave standing permission for exactly those in Settings;
// - never types an ID, bank or passport number;
// - never answers a diversity question (gender, race, veteran, disability…) unless the user chose
//   "decline to self-identify" in Hirivo, and then only with the decline option;
// - never overwrites anything already filled or chosen.
// Imported only by the content script, so it must not import from src/services (keeps content.js
// a single self-contained file).
import type { FillJobContext, FillProfile, ProfileField, SavedAnswer } from './profileTypes';
import { describe as describeField } from './formFill';

export type QuestionKind = 'text' | 'textarea' | 'select' | 'combobox' | 'typeahead' | 'radio' | 'checkboxes' | 'checkbox' | 'yesno' | 'listbox';

export interface Question {
  id: string;
  kind: QuestionKind;
  label: string;
  required: boolean;
  options: string[];
  inputType: string;
  maxLength?: number;
  hint?: string; // the small print under the question
  answered: boolean;
  els: HTMLElement[];
  /** For a box that searches for places: what the user's city is called, and where it is. */
  place?: { names: string[]; within: string[] };
  /** The profile detail this asks for, so an answer the user types can be kept there too. */
  field?: ProfileField;
}

/** What the engine decided for a question. `value` is an option text for choices, text otherwise. */
export type Decision = { fill: string | string[]; source: 'profile' | 'ai' } | { leave: string } | { ask: true };

export interface FillContext extends Partial<FillJobContext> {
  company: string;
  jobCountry?: string;
  source?: string; // where the user found the job, e.g. "LinkedIn", "Company website"
}

// ---------- reading the form ----------

const clean = (s: string | null | undefined) =>
  (s || '')
    .replace(/[*✱]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\s+([?.:,])/g, '$1')
    .trim()
    .slice(0, 400);
const textOf = (el: Element | null | undefined) => clean((el as HTMLElement | null)?.innerText || el?.textContent || '');

/** Rendered at all (steps of a form that aren't showing yet are display:none). */
export const shown = (el: Element): boolean => (typeof (el as any).checkVisibility === 'function' ? (el as any).checkVisibility({ visibilityProperty: true }) : true);

function hidden(el: HTMLElement): boolean {
  if (el.getAttribute('aria-hidden') === 'true' || el.closest('[aria-hidden="true"], [hidden]')) return true;
  const style = el.getAttribute('style') || '';
  if (/display:\s*none|visibility:\s*hidden/.test(style)) return true;
  if (shown(el)) return false;
  // Styled radios and checkboxes hide the real input and show its label instead.
  const label = /^(radio|checkbox)$/.test((el as HTMLInputElement).type || '') && (el.closest('label') || (el.id && look(el, `label[for="${CSS.escape(el.id)}"]`)));
  return !(label && shown(label as Element));
}

/** Looks something up in the same document or shadow tree as the element. */
const look = (el: Element, selector: string): Element | null => (el.getRootNode() as ParentNode).querySelector?.(selector) ?? null;
const byId = (el: Element, id: string) => (id ? look(el, `#${CSS.escape(id)}`) : null);

/** The page, plus what a plain querySelector can't see into: open shadow trees and same-site frames. */
export function rootsIn(root: ParentNode = document, depth = 0): ParentNode[] {
  const out: ParentNode[] = [root];
  if (depth > 5) return out;
  for (const el of Array.from(root.querySelectorAll<HTMLElement>('*'))) {
    if (el.shadowRoot && el.id !== 'hirivo-fill-report') out.push(...rootsIn(el.shadowRoot, depth + 1));
    else if (el.tagName === 'IFRAME') {
      try {
        const doc = (el as HTMLIFrameElement).contentDocument;
        if (doc?.querySelector('input, select, textarea')) out.push(...rootsIn(doc, depth + 1));
      } catch {
        /* another site's frame */
      }
    }
  }
  return out;
}

const SKIP_TYPES = /^(hidden|submit|button|image|reset|file|search|password)$/;
const SKIP_NAMES = /recaptcha|captcha|honeypot|^iti-|search-input/i;

/** Label text for a single control, or the heading above a group of options. */
function labelFor(el: HTMLElement, group: HTMLElement[] = [el]): string {
  const byIds = (el.getAttribute('aria-labelledby') || '')
    .split(/\s+/)
    .map((id) => textOf(byId(el, id)))
    .join(' ')
    .trim();
  if (byIds && group.length === 1) return byIds;
  if (group.length === 1) {
    if (el.id) {
      const forLabel = look(el, `label[for="${CSS.escape(el.id)}"]`);
      if (forLabel && textOf(forLabel)) return textOf(forLabel);
    }
    const wrap = el.closest('label');
    // A label that wraps a whole widget (Lever) also holds helper text like "No location found";
    // its own heading element, when it has one, is the question.
    const own = wrap?.querySelector('[class*="label"], [class*="title"], legend');
    if (own && textOf(own)) return textOf(own);
    if (wrap && textOf(wrap)) return textOf(wrap);
    if (el.getAttribute('aria-label')) return clean(el.getAttribute('aria-label'));
  }
  const groupEl = el.closest('[role="radiogroup"], [role="group"], fieldset');
  const legend = groupEl?.querySelector('legend') || (groupEl?.getAttribute('aria-labelledby') ? byId(el, groupEl.getAttribute('aria-labelledby')!) : null);
  if (legend && textOf(legend)) return textOf(legend);
  if (group.length > 1 && groupEl?.getAttribute('aria-label')) return clean(groupEl.getAttribute('aria-label'));

  // Climb to the question's container and take its heading (Lever cards, Ashby field entries…).
  const optionLabels = group.flatMap((g) => [g.closest('label'), g.id ? look(g, `label[for="${CSS.escape(g.id)}"]`) : null]).filter(Boolean) as Element[];
  let node: HTMLElement | null = el.parentElement;
  for (let depth = 0; node && depth < 6; depth++, node = node.parentElement) {
    const controls = Array.from(node.querySelectorAll<HTMLElement>('input, select, textarea')).filter((c) => !hidden(c) && !SKIP_TYPES.test((c as HTMLInputElement).type || ''));
    if (controls.some((c) => !group.includes(c) && !c.closest('[class*="yesno"]'))) break; // reached a container of several questions
    const heading = Array.from(node.querySelectorAll('legend, label, [class*="label"], [class*="question-title"], [class*="title"], h3, h4')).find(
      (h) => !group.some((g) => h.contains(g)) && !optionLabels.some((o) => o === h || o.contains(h)) && textOf(h)
    );
    if (heading) return textOf(heading);
  }
  // A web component keeps its label on the element that hosts the shadow tree.
  const shadowHost = (el.getRootNode() as ShadowRoot).host as HTMLElement | undefined;
  if (shadowHost) {
    const said = clean(shadowHost.getAttribute('label') || shadowHost.getAttribute('aria-label')) || (shadowHost.id && textOf(look(shadowHost, `label[for="${CSS.escape(shadowHost.id)}"]`)));
    if (said) return said;
    if (/^(label|legend|h3|h4)$/i.test(shadowHost.previousElementSibling?.tagName || '')) return textOf(shadowHost.previousElementSibling);
  }
  return clean(el.getAttribute('placeholder')) || describeField(el as HTMLInputElement);
}

/** The small print that belongs to a question ("Max 200 words", "Include country code"). */
function hintFor(el: HTMLElement): string | undefined {
  const text = (el.getAttribute('aria-describedby') || '')
    .split(/\s+/)
    .map((id) => byId(el, id))
    .filter((n): n is Element => !!n && !/error|invalid/i.test(`${n.id} ${n.className}`))
    .map(textOf)
    .join(' ')
    .trim();
  return text ? text.slice(0, 200) : undefined;
}

const STARRED = /[*✱]\s*$|\(required\)/i;
/** Marked required by the control, a star, or "(required)" in its label. */
function isRequired(el: HTMLElement): boolean {
  if ((el as HTMLInputElement).required || el.getAttribute('aria-required') === 'true') return true;
  const label = (el.id && look(el, `label[for="${CSS.escape(el.id)}"]`)) || el.closest('label') || byId(el, (el.getAttribute('aria-labelledby') || '').split(/\s+/)[0]);
  if (label && STARRED.test((label.textContent || '').trim())) return true;
  return (el.getRootNode() as ShadowRoot).host?.hasAttribute('required') ?? false;
}

/** Ticked, for real inputs and for ARIA widgets. */
export const isOn = (el: HTMLElement) => (el as HTMLInputElement).checked === true || ['aria-checked', 'aria-pressed', 'aria-selected'].some((a) => el.getAttribute(a) === 'true') || el.getAttribute('data-state') === 'checked';

function optionText(input: HTMLInputElement): string {
  const byFor = input.id ? look(input, `label[for="${CSS.escape(input.id)}"]`) : null;
  return textOf(byFor) || textOf(input.closest('label')) || clean(input.getAttribute('aria-label')) || textOf(byId(input, input.getAttribute('aria-labelledby') || '')) || (input.tagName === 'INPUT' ? '' : textOf(input)) || textOf(input.nextElementSibling) || clean(input.value);
}

const PLACEHOLDER_OPTION = /^(select|choose|please select|--|—|-)\b|^$/i;

/** A text box that only keeps a value picked from its suggestion list (Lever, Ashby locations). */
function isTypeahead(el: HTMLElement): boolean {
  return (
    el.hasAttribute('aria-autocomplete') ||
    /autocomplete|typeahead|location-input/i.test(el.className) ||
    !!el.parentElement?.querySelector(':scope > [class*="dropdown"], :scope > [role="listbox"]')
  );
}

/** Whether a click or keystroke on `t` was meant for this question. */
export const belongsTo = (q: Question, t: Element) => q.els.some((e) => e === t || e.contains(t) || (q.kind === 'combobox' && Boolean(shellOf(e)?.contains(t))) || (e.id !== '' && t.closest('label')?.getAttribute('for') === e.id) || Boolean(t.closest('label')?.contains(e)));

/** The whole dropdown around its search box, where the chosen value is shown. */
const shellOf = (el: Element) => el.closest('[class*="select-shell"]') || el.closest('[class*="select__control"]') || el.closest('[class*="container"]');

let seq = 0;
const qid = () => `hq${++seq}`;

/** Every question on the page. */
export const findQuestions = (root: ParentNode = document): Question[] => rootsIn(root).flatMap(questionsIn);

function questionsIn(root: ParentNode): Question[] {
  const out: Question[] = [];
  const seen = new Set<Element>();

  // Ashby-style Yes/No buttons (with a hidden checkbox behind them).
  for (const box of Array.from(root.querySelectorAll<HTMLElement>('[class*="yesno"], [data-hirivo-yesno]'))) {
    const buttons = Array.from(box.querySelectorAll<HTMLButtonElement>('button')).filter((b) => /^(yes|no)$/i.test(textOf(b)));
    if (buttons.length !== 2) continue;
    box.querySelectorAll('input').forEach((i) => seen.add(i));
    buttons.forEach((b) => seen.add(b));
    const pressed = buttons.some((b) => b.getAttribute('aria-pressed') === 'true');
    out.push({ id: qid(), kind: 'yesno', label: labelFor(buttons[0], buttons as HTMLElement[]), required: /required/i.test(box.parentElement?.innerHTML.slice(0, 600) || ''), options: ['Yes', 'No'], inputType: 'buttons', answered: pressed, els: buttons });
  }

  // ARIA radios, checkboxes and switches that aren't real inputs (Radix, Headless UI, Workday).
  for (const el of Array.from(root.querySelectorAll<HTMLElement>('[role="radio"]:not(input), [role="checkbox"]:not(input), [role="switch"]:not(input)'))) {
    if (seen.has(el) || hidden(el) || el.getAttribute('aria-disabled') === 'true') continue;
    const role = el.getAttribute('role')!;
    const box = el.closest(role === 'radio' ? '[role="radiogroup"]' : 'fieldset, [role="group"]');
    const group = box ? Array.from(box.querySelectorAll<HTMLElement>(`[role="${role}"]:not(input)`)) : [el];
    group.forEach((g) => seen.add(g));
    box?.querySelectorAll('input[aria-hidden="true"]').forEach((i) => seen.add(i));
    const kind: QuestionKind = role === 'radio' ? 'radio' : group.length > 1 ? 'checkboxes' : 'checkbox';
    out.push({
      id: qid(),
      kind,
      label: kind === 'checkbox' ? optionText(el as HTMLInputElement) || labelFor(el) : labelFor(el, group),
      required: box?.getAttribute('aria-required') === 'true' || group.some(isRequired),
      options: kind === 'checkbox' ? ['Yes'] : group.map((g) => optionText(g as HTMLInputElement)),
      inputType: `aria-${role}`,
      answered: group.some(isOn),
      els: group,
    });
  }
  // Dropdowns opened from a button.
  for (const el of Array.from(root.querySelectorAll<HTMLElement>('button[aria-haspopup="listbox"], [role="combobox"]:not(input)'))) {
    if (seen.has(el) || hidden(el) || (el as HTMLButtonElement).disabled || el.querySelector('input:not([type="hidden"])')) continue;
    seen.add(el);
    const label = labelFor(el);
    const value = textOf(el);
    const empty = !value || el.hasAttribute('data-placeholder') || PLACEHOLDER_OPTION.test(value) || value === label;
    out.push({ id: qid(), kind: 'listbox', label, required: isRequired(el), options: [], inputType: 'listbox', answered: !empty, els: [el] });
  }
  // Rich-text boxes.
  for (const el of Array.from(root.querySelectorAll<HTMLElement>('[contenteditable="true"], [contenteditable=""]'))) {
    if (hidden(el) || el.parentElement?.closest('[contenteditable="true"], [contenteditable=""]')) continue;
    out.push({ id: qid(), kind: 'textarea', label: labelFor(el), required: isRequired(el), options: [], inputType: 'richtext', hint: hintFor(el), answered: !!textOf(el), els: [el] });
  }

  const controls = Array.from(root.querySelectorAll<HTMLElement>('input, select, textarea'));
  for (const el of controls) {
    if (seen.has(el)) continue;
    const input = el as HTMLInputElement;
    const type = (input.type || '').toLowerCase();
    if (SKIP_TYPES.test(type) || SKIP_NAMES.test(input.name || input.id || '') || input.disabled || hidden(el)) continue;
    if ((input as any).readOnly && el.getAttribute('role') !== 'combobox') continue;

    if (type === 'radio' || type === 'checkbox') {
      // Options of one question share a name, or (Ashby "how did you hear") a field container.
      const container = el.closest<HTMLElement>('fieldset, [role="group"], [role="radiogroup"], [class*="fieldEntry"], [class*="field-entry"], .application-question, li.application-question');
      let group = input.name ? controls.filter((c) => (c as HTMLInputElement).type === type && (c as HTMLInputElement).name === input.name) : [el];
      if (group.length === 1 && type === 'checkbox' && container) {
        const inBox = Array.from(container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')).filter((c) => !hidden(c));
        if (inBox.length > 1) group = inBox;
      }
      group.forEach((g) => seen.add(g));
      const boxes = group as HTMLInputElement[];
      const kind: QuestionKind = type === 'radio' ? 'radio' : boxes.length > 1 ? 'checkboxes' : 'checkbox';
      out.push({
        id: qid(),
        kind,
        label: kind === 'checkbox' ? optionText(input) || labelFor(el) : labelFor(el, group),
        required: boxes.some((b) => b.required || b.getAttribute('aria-required') === 'true') || (kind === 'checkbox' && isRequired(el)) || container?.getAttribute('aria-required') === 'true',
        options: kind === 'checkbox' ? ['Yes'] : boxes.map(optionText),
        inputType: type,
        answered: boxes.some((b) => b.checked),
        els: group,
      });
      continue;
    }

    seen.add(el);
    const label = labelFor(el);
    const required = isRequired(el) || STARRED.test(label);
    const hint = hintFor(el);
    if (el.tagName === 'SELECT') {
      const sel = el as HTMLSelectElement;
      const options = Array.from(sel.options).map((o) => clean(o.text)).filter((t) => !PLACEHOLDER_OPTION.test(t));
      out.push({ id: qid(), kind: 'select', label, required, options, hint, inputType: 'select', answered: !!sel.value && !PLACEHOLDER_OPTION.test(clean(sel.selectedOptions[0]?.text)), els: [el] });
    } else if (el.getAttribute('role') === 'combobox' || el.classList.contains('select__input') || isTypeahead(el)) {
      const reactSelect = el.closest('.select__control, [class*="select__control"]') || el.closest('[class*="select-shell"]');
      const answered = !!shellOf(el)?.querySelector('[class*="single-value"], [class*="multi-value"]') || !!input.value;
      out.push({ id: qid(), kind: reactSelect ? 'combobox' : 'typeahead', label, required, options: [], inputType: 'combobox', answered, els: [el] });
    } else {
      const max = Number(el.getAttribute('maxlength')) || undefined;
      out.push({ id: qid(), kind: el.tagName === 'TEXTAREA' ? 'textarea' : 'text', label, required, options: [], hint, inputType: type || 'text', maxLength: max, answered: !!input.value.trim(), els: [el] });
    }
  }
  return out;
}

// ---------- deciding ----------

// Diversity / protected-attribute questions: the user's own choice, never Hirivo's.
export const SENSITIVE = /\b(gender|sex|pronouns?|race|racial|ethnic(?:ity)?|hispanic|latin[oax]|veteran|disabilit(?:y|ies)|sexual orientation|lgbt\w*|transgender|religio\w*|caste|date of birth|birth ?date|marital|pregnan\w*|national origin)\b/i;
// Agreements: the user reads and accepts these themselves.
export const CONSENT = /\b(i (?:agree|consent|acknowledge|certify|confirm|understand|attest|accept)|privacy (?:policy|notice)|terms (?:and|&) conditions|terms of (?:use|service)|consent|acknowledg\w*|certif(?:y|ication)|attest\w*|true and (?:complete|correct|accurate)|background (?:check|verification)|data (?:processing|retention|protection))\b/i;
/** Numbers that identify a person or an account. Hirivo never stores, asks an AI for, or types these. */
export const SECRET = /\b(aadhaa?r|pan (?:card|number|no)|passport (?:number|no)|ssn|social security|tax id|national id|driv(?:er'?s?|ing) licen[cs]e|bank|account (?:number|no)|ifsc|iban|credit card|debit card|card number|password|passcode|otp|one[- ]time|(?:verification|security) code)\b/i;
/** The two routine agreements a user can give standing permission for. */
const ROUTINE = /privacy (?:policy|notice|statement)|(?:process\w*|stor\w*|retain\w*|retention|use|collect\w*) (?:of )?(?:my|your|this) (?:personal |application )?(?:data|information)|data (?:protection|processing|privacy)|\b(?:true|accurate|correct|truthful)\b/i;
/** Anything that gives something away beyond that stays with the user, even in the same sentence. */
const NEVER_ACCEPT = /arbitrat|non[- ]?compet|non[- ]?solicit|background|reference check|drug|credit check|marketing|newsletter|promotion|talent (?:community|pool|network)|future (?:opening|opportunit|role|vacanc|position)|\bsms\b|whats ?app|text messages?|record(?:ed|ing)\b|notetaker|\bterms\b|waive|liabilit|\bsell\b|bond|training cost|\bfees?\b|deposit/i;
const AGREE_OPTION = /^(?:yes|i (?:have read|agree|accept|consent|acknowledge|confirm|certify|understand)|agreed?|accept(?:ed)?|acknowledged?|confirm(?:ed)?|consent|true)\b/i;
/** Questions whose honest answer depends on the job, so an old answer can't be reused. */
const JOB_BOUND = /\b(?:sponsor\w*|visa|authori[sz]ed to work|right to work|office|on[- ]?site|hybrid|relocat\w*|commut\w*|referr\w*|cover letter|how did you (?:hear|find)|this (?:role|position|job|company|internship|opportunity|team)|our (?:company|team|mission|product|values)|join us|work (?:here|with us|for us)|why (?:do|are|would) you)\b/i;

/** Never kept, in any form: personal, legal and secret. */
export const keepable = (label: string) => label.length >= 3 && !SENSITIVE.test(label) && !CONSENT.test(label) && !SECRET.test(label);
/** Whether an answer the user types to this question can be kept for the next form. */
export const reusable = (label: string, company = '') =>
  keepable(label) && !JOB_BOUND.test(label) && !(company.length > 2 && label.toLowerCase().includes(company.toLowerCase()));

const DECLINE_OPTION = /decline|prefer not|choose not|not (?:to )?(?:say|disclose|answer|self[- ]identify)|don'?t wish|do not wish|rather not|not represented|not listed/i;

const YES = /^(yes|y|true|i am|i do|i will|i can)\b/i;
const NO = /^(no|n|false|i am not|i do not|i don't|i will not|i won't)\b/i;

// Indian college short forms, so "IIT Roorkee" matches "Indian Institute of Technology Roorkee".
const SHORT_FORMS: [RegExp, string][] = [
  [/\biiit\b/g, 'indian institute of information technology'],
  [/\biit\b/g, 'indian institute of technology'],
  [/\bnit\b/g, 'national institute of technology'],
  [/\biim\b/g, 'indian institute of management'],
  [/\bbits\b/g, 'birla institute of technology and science'],
  [/\biisc\b/g, 'indian institute of science'],
];
const norm = (s: string) => SHORT_FORMS.reduce((t, [re, long]) => t.replace(re, long), s.toLowerCase().replace(/[^a-z0-9+#]+/g, ' ')).replace(/\s+/g, ' ').trim();

const UNIT_DAYS: Record<string, number> = { day: 1, week: 7, month: 30, year: 365 };
/** "30 days" → 30, "1 month" → 30, "Immediately" → 0; undefined when it isn't a duration. */
export function daysOf(text: string): number | undefined {
  const t = text.toLowerCase().trim();
  if (/^(?:immediate(?:ly)?|asap|right away|now|0 days?|no notice|already serving|currently not working)$/.test(t)) return 0;
  const m = t.match(/^(?:within |in )?(\d+(?:\.\d+)?)\s*(day|week|month|year)s?$/);
  return m ? Math.round(Number(m[1]) * UNIT_DAYS[m[2]]) : undefined;
}
/** A duration option: exactly N days, a window up to N days, or more than N days. */
function optionDays(option: string): { exact?: number; upTo?: number; over?: number } | undefined {
  const t = option.toLowerCase().replace(/[()]/g, ' ').replace(/\s+/g, ' ').trim();
  if (/^(?:immediate(?:ly)?|immediate joiner|asap|0 days?)\b/.test(t)) return { exact: 0, upTo: 0 };
  const unit = (n: string, u: string) => Math.round(Number(n) * UNIT_DAYS[u.replace(/s$/, '')]);
  let m = t.match(/(\d+(?:\.\d+)?)\s*(?:-|–|to)\s*(\d+(?:\.\d+)?)\s*(day|week|month|year)s?/);
  if (m) return { upTo: unit(m[2], m[3]) };
  m = t.match(/(?:more than|over|above|greater than|beyond|>)\s*(\d+(?:\.\d+)?)\s*(day|week|month|year)s?|(\d+(?:\.\d+)?)\s*\+\s*(day|week|month|year)s?/);
  if (m) return { over: unit(m[1] || m[3], m[2] || m[4]) };
  m = t.match(/(?:within|less than|under|up ?to|upto|<|by)\s*(\d+(?:\.\d+)?)\s*(day|week|month|year)s?/);
  if (m) return { upTo: unit(m[1], m[2]) };
  m = t.match(/^(\d+(?:\.\d+)?)\s*(day|week|month|year)s?$/);
  if (m) return { exact: unit(m[1], m[2]), upTo: unit(m[1], m[2]) };
  return undefined;
}

/** The option that best matches an answer, or -1. Handles yes/no, number ranges and loose text. */
export function pickOption(options: string[], answer: string): number {
  const a = norm(answer);
  if (!a) return -1;
  const opts = options.map(norm);
  let i = opts.indexOf(a);
  if (i >= 0) return i;
  // "Yes" picks a plain Yes. When the only yeses are variants ("Yes, EU Blue Card", "Yes, H-1B"),
  // choosing one would claim something the user never said, so the question is left for them.
  const yesNo = (word: 'yes' | 'no') => {
    const exact = opts.indexOf(word);
    if (exact >= 0) return exact;
    const variants = opts.map((o, k) => (new RegExp(`^${word}\\b`).test(o) ? k : -1)).filter((k) => k >= 0);
    return variants.length === 1 ? variants[0] : -1;
  };
  if (YES.test(answer.trim())) return yesNo('yes');
  if (NO.test(answer.trim())) return yesNo('no');
  const n = Number(answer.replace(/[^\d.]/g, ''));
  if (/^\s*\d+(\.\d+)?\s*(years?|yrs?)?\s*$/i.test(answer) && Number.isFinite(n)) {
    i = options.findIndex((o) => {
      const range = o.match(/(\d+(?:\.\d+)?)\s*(?:-|–|to)\s*(\d+(?:\.\d+)?)/);
      if (range) return n >= Number(range[1]) && n <= Number(range[2]);
      const atLeast = o.match(/(\d+(?:\.\d+)?)\s*\+|(?:more than|over|at least)\s*(\d+(?:\.\d+)?)|(\d+(?:\.\d+)?)\s*(?:or more|and above)/i);
      if (atLeast) return n >= Number(atLeast[1] || atLeast[2] || atLeast[3]);
      const under = o.match(/(?:less than|under|below|<)\s*(\d+(?:\.\d+)?)/i);
      if (under) return n < Number(under[1]);
      return Number(o.match(/^\s*(\d+(?:\.\d+)?)\b/)?.[1]) === n;
    });
    if (i >= 0) return i;
  }
  const days = daysOf(answer);
  if (days !== undefined) {
    const optDays = options.map(optionDays);
    i = optDays.findIndex((d) => d?.exact === days);
    if (i >= 0) return i;
    // "Within 30 days" for 15 days: the tightest window that still holds the answer.
    const windows = optDays.map((d, k) => ({ d, k })).filter((x) => x.d?.upTo !== undefined && days <= x.d.upTo!).sort((x, y) => x.d!.upTo! - y.d!.upTo!);
    if (windows.length) return windows[0].k;
    i = optDays.findIndex((d) => d?.over !== undefined && days > d.over);
    if (i >= 0) return i;
  }
  i = opts.findIndex((o) => o.length > 1 && (o.startsWith(a) || a.startsWith(o)));
  if (i >= 0) return i;
  i = opts.findIndex((o) => (o.length > 2 && a.includes(o)) || (a.length > 2 && o.includes(a)));
  if (i >= 0) return i;
  const words = new Set(a.split(' ').filter((w) => w.length > 1));
  let best = -1;
  let bestShare = 0.6;
  opts.forEach((o, k) => {
    const ow = o.split(' ').filter((w) => w.length > 1);
    const share = ow.length ? ow.filter((w) => words.has(w)).length / ow.length : 0;
    if (share > bestShare) [best, bestShare] = [k, share];
  });
  return best;
}

const COUNTRIES: [string, RegExp][] = [
  ['India', /\b(india|bengaluru|bangalore|mumbai|delhi|ncr|gurgaon|gurugram|noida|hyderabad|pune|chennai|kolkata|ahmedabad|kochi|jaipur|lucknow|chandigarh|indore|coimbatore)\b/i],
  ['United States', /\b(united states|usa|u\.s\.a?\.?|new york|san francisco|seattle|austin|boston|chicago|los angeles|california|texas)\b/i],
  ['United Kingdom', /\b(united kingdom|uk|england|london|manchester|edinburgh)\b/i],
  ['Canada', /\b(canada|toronto|vancouver|montreal)\b/i],
  ['Germany', /\b(germany|berlin|munich|hamburg)\b/i],
  ['France', /\b(france|paris)\b/i],
  ['Singapore', /\bsingapore\b/i],
  ['Australia', /\b(australia|sydney|melbourne)\b/i],
  ['Netherlands', /\b(netherlands|amsterdam)\b/i],
  ['Ireland', /\b(ireland|dublin)\b/i],
  ['United Arab Emirates', /\b(uae|united arab emirates|dubai|abu dhabi)\b/i],
  ['Japan', /\b(japan|tokyo)\b/i],
];

/** The country a location string points to, if it names exactly one. */
export function countryOf(text: string): string | undefined {
  const hits = COUNTRIES.filter(([, re]) => re.test(text)).map(([c]) => c);
  return hits.length === 1 ? hits[0] : undefined;
}

const has = (v: string | undefined | null): v is string => !!v && !!v.trim();

const yesNo = (v: boolean | undefined) => (v === undefined ? undefined : v ? 'Yes' : 'No');

/** For choice questions, the first candidate that matches an option (as that option's text). */
function choose(q: Question, ...candidates: (string | undefined)[]): string | undefined {
  const cands = candidates.filter(has);
  if (!q.options.length) return cands[0];
  for (const c of cands) {
    const i = pickOption(q.options, c);
    if (i >= 0) return q.options[i];
  }
  return undefined;
}

// Working from the company's office: anchor days, hybrid weeks, "willing to work from Pune".
const OFFICE = /anchor days?|in[- ]office|commit to (?:working|work)|days? (?:a|per|each) week (?:in|at|from)|work(?:ing)? (?:from|at|out of) (?:our|the|one of our|their|your) [\w\s,-]*office|hybrid (?:model|work|setup|arrangement|schedule|policy|role)|work(?:ing)? (?:on[- ]?site|onsite|from (?:the )?office)|return to office|come (?:in)?to (?:the|our) office|willing to work from|comfortable (?:working|commuting)/i;
function officeAnswer(ctx: FillContext, q: Question) {
  const label = ` ${q.label.toLowerCase().replace(/[^a-z ]+/g, ' ')} `;
  const named = (ctx.knownCities || []).filter((c) => label.includes(` ${c} `));
  if (ctx.officeOk === 'no') return 'No';
  if (named.length) {
    if (named.some((c) => (ctx.reachCities || []).includes(c)) || ctx.relocate) return 'Yes';
    return { leave: `Is ${named[0].replace(/\b\w/g, (m) => m.toUpperCase())} too far for you? Answer this one yourself.` };
  }
  if (ctx.officeOk === 'yes') return 'Yes';
  if (ctx.jobCity && ctx.homeCity) return { leave: `This office is in ${ctx.jobCity}, outside your area around ${ctx.homeCity}. Answer it yourself, or set “Open to relocating” in You.` };
  return { leave: 'Hirivo doesn’t know where this office is. Set your city and work modes in Matches → Edit, or answer it yourself.' };
}

function experienceAnswer(p: FillProfile, q: Question) {
  if (p.yearsExperience === undefined) return undefined;
  const years = Math.round(p.yearsExperience);
  if (years === 0 && q.options.length) {
    const fresher = q.options.find((o) => /fresher|no (?:prior )?experience|^none$|entry|student|0\s*years?$/i.test(o.trim()));
    if (fresher) return fresher;
  }
  return String(years);
}

function internshipAnswer(p: FillProfile, q: Question) {
  if (!p.availableMonths) return { leave: 'Add how many months you can intern in Settings → Answers.' };
  const asked = Number(q.label.match(/(\d+)[- ]?months?/i)?.[1]);
  if (asked && (q.kind === 'yesno' || q.kind === 'radio' || q.kind === 'select' || q.kind === 'combobox')) return p.availableMonths >= asked ? 'Yes' : 'No';
  return choose(q, `${p.availableMonths} months`, String(p.availableMonths));
}

// Answers that are true for anyone who found the job online, in order of preference.
const HEARD_FALLBACK = ['Job board', 'Online job board', 'Job portal', 'Job site', 'Online', 'Internet', 'Job search', 'Other'];
function heardAnswer(p: FillProfile, ctx: FillContext, q: Question) {
  const known = [ctx.source, p.howDidYouHear].filter(has);
  if (!q.options.length) return known[0] || 'Online job board';
  // Applying on the company's own careers page is itself true when nothing better is known.
  const own = ctx.company ? [`${ctx.company} website`, `${ctx.company} careers`, `${ctx.company} careers page`] : [];
  return choose(q, ...known, ...known.map((k) => k.replace(/\s*\(job board\)$/i, '')), ...HEARD_FALLBACK.slice(0, -1), ...own, 'Company website', 'Careers page', 'Other');
}

/** A dropdown of phone country codes, whatever it is called: "India (+91)", "+91", "IN +91". */
const isDialList = (q: Question) => q.options.length > 3 && q.options.slice(0, 40).filter((o) => /\+\s?\d{1,4}\b/.test(o)).length >= Math.min(q.options.length, 40) * 0.7;
/** The user's own country code in such a list: by country first, because +1 and +44 belong to several. */
function dialAnswer(p: FillProfile, q: Question): string | undefined {
  if (!q.options.length) return p.country || p.dialCode;
  const code = p.dialCode.replace(/\D/g, '');
  const name = p.country.toLowerCase();
  const withCode = (o: string) => !!code && new RegExp(`(?:^|\\D)${code}(?!\\d)`).test(o);
  const named = (o: string) => !!name && norm(o).replace(/[+\d]+/g, '').trim() === name;
  return q.options.find((o) => named(o) && withCode(o)) || q.options.find(named) || q.options.find(withCode);
}

/** The number as this box wants it: without +91 when the country code has its own box next to it. */
function phoneFor(p: FillProfile, q: Question): string {
  if (!p.phone) return '';
  const beside = !q.els[0]?.closest('.iti') && besideDialList(q.els[0]);
  return beside && p.phoneLocal ? p.phoneLocal : p.phone;
}
function besideDialList(el: HTMLElement | undefined): boolean {
  if (!el) return false;
  const near = Array.from((el.closest('form') || el.getRootNode() as ParentNode).querySelectorAll<HTMLElement>('input:not([type="hidden"]), select, textarea, button, [role="combobox"]')).filter((c) => !hidden(c));
  const before = near[near.indexOf(el) - 1];
  if (!before) return false;
  if (before.tagName === 'SELECT') return Array.from((before as HTMLSelectElement).options).filter((o) => /\+\s?\d/.test(o.text)).length > 3;
  // A dropdown that shows its choice as text: "+91", "India +91".
  return /^\D{0,40}\+\s?\d{1,4}\)?$/.test(textOf(before) || textOf(shellOf(before)));
}

/** The city, in the words a place search understands. */
function cityAnswer(p: FillProfile, q: Question, inText: string): Answer {
  if (!p.city) return { leave: 'Which city do you live in? Hirivo keeps your answer for every form.' };
  if (q.kind === 'text' || q.kind === 'textarea') return inText || p.city;
  q.place = { names: p.cityNames.length ? p.cityNames : [p.city], within: [p.state, p.country].filter(Boolean) };
  return p.city;
}

const SKILL_YEARS = /how many years (?:of )?(?:experience )?(?:do you have )?(?:of |with |in |using )*(.*?)(?: experience)?(?: do you have)?\s*\??$|years? of (.+?) experience/i;
const GENERAL = /^(?:(?:total|overall|relevant|professional|work|working|industry|full[- ]?time|post[- ]?(?:college|graduation)|prior|paid|experience|have|do|you|your|the|in|of|and|or|years?|this|role|field|similar|a|total) ?)*$/i;
/** "Years of React experience" is about React. What the resume never mentions is none; the rest is for the resume to say, not the user's total. */
function skillYears(p: FillProfile, q: Question): Answer {
  const m = q.label.replace(/\s+/g, ' ').match(SKILL_YEARS);
  const skill = (m?.[1] || m?.[2] || '').trim();
  if (!skill || GENERAL.test(skill)) return experienceAnswer(p, q);
  if (!p.resumeText) return { ask: true };
  const parts = skill.toLowerCase().split(/[^a-z0-9+#]+|(?<=#)(?=\.)/).filter((w) => w.length > 1 && !/^(?:and|or|js|with|the|in|of|experience)$/.test(w));
  if (!parts.length || parts.some((w) => p.resumeText.includes(w))) return { ask: true };
  if (!q.options.length) return '0';
  return q.options.find((o) => /^\s*(?:none|no\b|0\b|zero)/i.test(o)) || q.options.find((o) => /less than (?:1|one|a)\b|under 1|<\s*1/i.test(o)) || { ask: true };
}

/** Rules that map a question to the user's saved profile. Order matters: first match wins. */
const TEXT_KINDS: QuestionKind[] = ['text', 'textarea', 'typeahead', 'combobox'];

type Answer = string | string[] | undefined | { leave: string } | { ask: true };
const RULES: { test: RegExp; not?: RegExp; kinds?: QuestionKind[]; field?: ProfileField; answer: (p: FillProfile, ctx: FillContext, q: Question) => Answer }[] = [
  { test: /(?:do not|don['’]?t|without|no|avoid) (?:use |using |the help of )?(?:any )?(?:ai\b|chat ?gpt|llms?\b|generative)|write (?:it|this|your answer) yourself|(?:not|never) (?:be )?(?:written|generated) by (?:an? )?(?:ai|llm)|ai[- ]generated (?:answers|responses|text)/i, answer: () => ({ leave: 'They ask you to write this one yourself, without AI.' }) },
  { test: /pronounc|phonetic/i, answer: () => ({ leave: 'Only you know how to say your name.' }) },
  { test: /\b(citizen|citizenship|permanent resident|nationality|passport)\b/i, answer: () => ({ leave: 'Answer this one yourself.' }) },
  {
    test: /\b(?:currently )?(?:based|located|living|live|residing|reside) (?:in|out of|within)\b/i,
    kinds: ['yesno', 'radio', 'select', 'combobox', 'listbox'],
    not: /which|what|where|relocat|willing/i,
    answer: (p, _c, q) => {
      const asked = countryOf(q.label);
      return asked && p.country ? yesNo(asked.toLowerCase() === p.country.toLowerCase()) : { leave: 'Hirivo can’t tell whether you live there; answer it yourself.' };
    },
  },
  {
    test: /\b(?:which|what) (?:u\.?s\.? )?state\b.*\b(?:live|reside|residence|located|based)|\bstate of residence\b|\bstate\b.*\b(?:united states|u\.s\.?|usa|us)\b/i,
    not: /authori|sponsor|legal|eligible/i,
    answer: (p, _c, q) => {
      const us = /united states|\bu\.?s\.?a?\b/i.test(q.label);
      if (!us || !p.country || /united states|^usa?$/i.test(p.country)) return choose(q, p.state);
      if (q.kind === 'text' || q.kind === 'textarea') return `I live in ${[p.city, p.country].filter(Boolean).join(', ')}, outside the United States`;
      return q.options.find((o) => /outside|not in|international|non[- ]us|n\/a|not applicable/i.test(o)) || { leave: `They ask for a US state and you live in ${p.country}. Check that this job takes people from there.` };
    },
  },
  { test: OFFICE, answer: (p, ctx, q) => officeAnswer(ctx, q) },
  { test: /accommodat\w*|adjustments?\b/i, answer: () => ({ leave: 'Your call: only you know what you need here.' }) },
  { test: /\b(?:employment|non[- ]?compete|non[- ]?solicit\w*|post[- ]employment) (?:agreements?|restrictions?|obligations?)\b|\bbound by\b/i, answer: () => ({ leave: 'Only you know your contract terms.' }) },
  { test: /\b(preferred|nick) ?name|name (?:you'?d|you would) (?:prefer|like)|what (?:should|would you like) (?:we|us to) call you\b/i, answer: (p) => p.firstName },
  { test: /\bfirst[\s_-]?name|given[\s_-]?name\b/i, answer: (p) => p.firstName },
  { test: /\b(last|family)[\s_-]?name|surname\b/i, answer: (p) => p.lastName },
  { test: /^(?:full )?name\??$|\bfull[\s_-]?name\b|^your (?:full )?name\b|legal name/i, not: /company|employer|school|reference|referr/i, answer: (p) => p.fullName },
  { test: /\be-?mail\b/i, not: /referr|reference/i, answer: (p) => p.email },
  { test: /country code|dial(?:l?ing)? code|calling code|phone code|\bisd\b/i, answer: (p, _c, q) => (isDialList(q) || q.kind !== 'text' ? dialAnswer(p, q) : p.dialCode) },
  { test: /^(?:mobile|phone|telephone|contact)(?: number| no\.?)?$|\bphone\b|\b(?:mobile|whatsapp|contact) (?:number|no)\b/i, not: /referr|reference|country code|app\b/i, kinds: ['text'], field: 'userPhone', answer: (p, _c, q) => phoneFor(p, q) },
  { test: /linkedin/i, not: /how did|hear about/i, kinds: TEXT_KINDS, field: 'linkedinUrl', answer: (p) => p.linkedinUrl },
  { test: /github/i, not: /contribut|pull request|project/i, kinds: TEXT_KINDS, field: 'githubUrl', answer: (p) => p.githubUrl },
  { test: /\b(portfolio|personal (?:website|site)|website|blog|other (?:url|link))\b/i, kinds: ['text'], field: 'portfolioUrl', answer: (p) => p.portfolioUrl },
  { test: /\b(?:previously|ever|formerly|before)\b.*\b(?:work(?:ed)?|employ\w*|consult\w*|intern\w*)\b.*\b(?:at|for|with|by)\b|^have you (?:worked|been employed|interned) (?:at|for|with|by)\b/i, answer: (p, ctx) => (ctx.company && p.resumeText ? (p.resumeText.includes(ctx.company.toLowerCase()) ? 'Yes' : 'No') : undefined) },
  { test: /^(?:your )?(?:current|present|most recent|latest) (?:company|employer|organi[sz]ation)(?: name)?\??$|^(?:company|employer)(?: name)?$/i, kinds: TEXT_KINDS, field: 'currentCompany', answer: (p) => p.currentCompany },
  { test: /^(?:your )?(?:current|present|most recent|latest) (?:job )?(?:title|role|designation|position)\??$|^(?:job )?(?:title|designation)$/i, kinds: TEXT_KINDS, field: 'currentTitle', answer: (p) => p.currentTitle },
  { test: /\b(?:10th|tenth|class (?:x|10)|ssc|secondary school|matric\w*)\b/i, not: /12th|xii|hsc|senior secondary/i, field: 'tenthPercent', answer: (p) => p.tenthPercent },
  { test: /\b(?:12th|twelfth|class (?:xii|12)|hsc|senior secondary|higher secondary|intermediate|puc)\b/i, field: 'twelfthPercent', answer: (p) => p.twelfthPercent },
  { test: /\b(?:c\.?g\.?p\.?a|gpa|cpi|sgpa|grade point|aggregate|academic score|percentage|marks)\b/i, field: 'cgpa', answer: (p) => p.cgpa },
  { test: /currently (?:pursuing|enrolled|studying)|are you (?:a )?(?:current |currently )?(?:student|enrolled)|still (?:in college|studying)|pursuing (?:a|your) degree/i, answer: (p) => yesNo(p.studying) },
  { test: /\b(?:current )?year of (?:study|studies|degree)|which year (?:are you|of)|current (?:academic )?year|\bsemester\b/i, not: /graduat|passing|completion/i, answer: (p, _c, q) => choose(q, p.yearOfStudy, p.studying === false ? 'Graduated' : '') },
  { test: /\b(branch|major|specialization|specialisation|discipline|stream|field of study|area of study|course name)\b/i, field: 'major', answer: (p) => p.major },
  { test: /\b(university|college|school|institution|alma mater)\b/i, not: /high school|degree|major|discipline|year|gpa|grade/i, field: 'userCollege', answer: (p) => p.college },
  { test: /highest (?:qualification|education|degree|level)|education(?:al)? (?:level|qualification)|level of education/i, answer: (p, _c, q) => choose(q, p.degree, p.degreeLevel, p.degreeLevel.replace("'s", ''), p.degreeLevel === "Bachelor's" ? 'Graduate' : p.degreeLevel === "Master's" ? 'Post Graduate' : '') },
  { test: /\b(highest )?(degree|qualification)\b/i, not: /year|gpa|grade|university|college|pursu|enrol|currently|level/i, answer: (p, _c, q) => choose(q, p.degree, p.degreeLevel) },
  { test: /\b(graduation|graduating|passing|completion) (?:year|date)|year of (?:graduation|passing)\b/i, field: 'graduationYear', answer: (p) => p.graduationYear },
  { test: /\b(total |overall |relevant )?(?:years? of|yrs? of) (?:professional |work |relevant |industry )?experience\b|how many years|\b(?:total|overall|work|professional|relevant|industry) experience\b|\bexperience \(?in years\)?/i, answer: (p, _c, q) => skillYears(p, q) },
  { test: /available for (?:a |an |the )?(\d+)[- ]?months?|(\d+)[- ]?months? (?:internship|duration|commitment)|internship duration|duration of (?:the )?internship|how long can you intern/i, answer: (p, _c, q) => internshipAnswer(p, q) },
  { test: /\b(?:18|eighteen)\+? years|\b18\+|at least 18|over 18|above 18|of legal (?:working )?age/i, answer: (p) => (p.adult ? 'Yes' : undefined) },
  { test: /\bstipend\b/i, not: /current|last|previous/i, field: 'expectedStipend', answer: (p) => p.expectedStipend },
  { test: /\bnotice period|serving notice|last working day\b/i, field: 'noticePeriod', answer: (p) => p.noticePeriod },
  { test: /\b(expected|desired|expectation|target)\b.*\b(ctc|salary|compensation|pay)\b|\bsalary expectations?\b/i, field: 'expectedCtc', answer: (p) => p.expectedCtc },
  { test: /\b(current|present|existing)\b.*\b(ctc|salary|compensation|pay)\b|^ctc$/i, field: 'currentCtc', answer: (p) => p.currentCtc },
  { test: /\b(earliest|when can you|availability to|available to) (?:start|join)|start date|joining date|date of joining\b/i, field: 'earliestStart', answer: (p) => p.earliestStart || p.noticePeriod },
  { test: /\brelocat/i, answer: (p) => (p.willingToRelocate ? (p.willingToRelocate === 'yes' ? 'Yes' : 'No') : undefined) },
  {
    test: /\b(sponsor\w*|visa|immigration case|work permit)\b/i,
    answer: (p, ctx, q) => {
      const country = countryOf(q.label) || ctx.jobCountry;
      if (!country || !p.authorizedCountries.length) return { leave: 'Depends on where this job is; answer it yourself.' };
      return p.authorizedCountries.some((c) => c.toLowerCase() === country.toLowerCase()) ? 'No' : 'Yes';
    },
  },
  {
    test: /\b(legally )?(authori[sz]ed|eligible|permitted|right) to work\b|\bwork authori[sz]ation\b/i,
    answer: (p, ctx, q) => {
      const country = countryOf(q.label) || ctx.jobCountry;
      if (!country || !p.authorizedCountries.length) return { leave: 'Depends on where this job is; answer it yourself.' };
      return p.authorizedCountries.some((c) => c.toLowerCase() === country.toLowerCase()) ? 'Yes' : 'No';
    },
  },
  { test: /\b(country of residence|country (?:do )?you (?:currently )?(?:live|reside)|current country|which country)\b|^country(?:\s*\(required\))?$/i, answer: (p, _c, q) => (isDialList(q) ? dialAnswer(p, q) : p.country) },
  { test: /^(?:current |home |your )?city\b|city of residence|^town\/city|^city\/town/i, not: /relocat|willing|preferred|office/i, kinds: TEXT_KINDS, field: 'preferredLocation', answer: (p, _c, q) => cityAnswer(p, q, p.city) },
  { test: /^(?:current )?state\b|state ?\/ ?(?:province|region)|^province|^region$/i, not: /statement/i, answer: (p, _c, q) => choose(q, p.state) },
  { test: /\b(?:pin ?code|postal ?code|zip(?: ?code)?|post ?code)\b/i, field: 'postalCode', answer: (p) => p.postalCode },
  { test: /\b(?:current |permanent |residential |home |full |postal |mailing )?address\b/i, not: /e-?mail|web|url|ip address|address(?:ing|ed) /i, field: 'address', answer: (p) => p.address },
  { test: /preferred (?:work |job |office )?(?:location|city)|location preference|which (?:office|location) (?:would you|do you) prefer/i, answer: (p, _c, q) => choose(q, p.city) },
  { test: /\btwitter\b|\bx\.com\b/i, answer: () => undefined },
  { test: /\b(current )?(location|city)\b|where are you (?:based|located)|based out of/i, not: /relocat|willing|preferred|office|hub|work from/i, kinds: TEXT_KINDS, field: 'preferredLocation', answer: (p, _c, q) => cityAnswer(p, q, p.location) },
  { test: /\bhow (?:did )?you (?:hear|heard|find|found|learn|learned|come across|came across)|where did you (?:hear|find|see)|^(?:lead |candidate |application |referral )?source$/i, answer: (p, ctx, q) => heardAnswer(p, ctx, q) },
  { test: /\blanguages?\b/i, not: /programming|coding|scripting|framework|tech|stack|query|proficien|cefr|native|rate your/i, answer: (p) => (p.languages.length ? p.languages : undefined) },
  { test: /\breferr(?:ed|al)\b.*\b(by|name|employee)\b|employee who referred/i, answer: () => ({ leave: 'Only if someone really referred you.' }) },
];

/** The profile detail a question asks for, if it is one Hirivo keeps. */
export const profileField = (q: Question) => RULES.find((r) => r.test.test(q.label) && !r.not?.test(q.label) && (!r.kinds || r.kinds.includes(q.kind)))?.field;

const isChoice = (q: Question) => q.kind !== 'text' && q.kind !== 'textarea' && q.kind !== 'typeahead';

/** The value a calendar field takes: "Within 30 days" → that day, "March 2027" → 2027-03-01; '' when unclear. */
function calendarDate(value: string, days: number | undefined, monthOnly: boolean, now = new Date()): string {
  let d: Date | undefined;
  if (days !== undefined) d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + days);
  else if (/^\d{4}$/.test(value.trim())) d = undefined; // a year alone isn't a date
  else if (/\d{4}/.test(value) && !Number.isNaN(Date.parse(value))) d = new Date(value);
  if (!d) return '';
  const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return monthOnly ? iso.slice(0, 7) : iso;
}

/**
 * Text boxes that name a unit get just the number: "Notice period (in days)" → "30",
 * "Expected CTC (in LPA)" → "6", "Stipend (per month)" → "10000".
 */
export function inUnits(q: Pick<Question, 'label' | 'inputType'>, value: string): string {
  const label = q.label.toLowerCase();
  const numeric = q.inputType === 'number';
  const days = daysOf(value);
  if (/^(date|month)$/.test(q.inputType)) return calendarDate(value, days, q.inputType === 'month');
  if (days !== undefined && (/\bin days\b|\(days\)|no\.? of days|number of days/.test(label) || numeric)) return String(days);
  if (days !== undefined && /\bin months\b|\(months\)/.test(label)) return String(Math.round(days / 30));
  const lakhs = value.match(/^\s*(\d+(?:\.\d+)?)\s*(?:lpa|lakhs?|lacs?|l)\b/i);
  if (lakhs && (/\bin lpa\b|\(lpa\)|in lakhs?|\(lakhs?\)/.test(label) || numeric)) return lakhs[1];
  if (lakhs && /per annum|annual|\(inr\)|in inr|in rupees|₹/.test(label)) return String(Math.round(Number(lakhs[1]) * 100000));
  if (numeric && /^\s*[\d.,]+\s*\S*$/.test(value)) return value.replace(/[^\d.]/g, '');
  return value;
}

const NEGATED = /\b(?:not|never|without|unable|don'?t|can'?t|won'?t)\b/i;
/** The answer the user gave to this question on an earlier form: same wording, or nearly the same. */
export function savedAnswer(q: Question, saved: SavedAnswer[] | undefined, company = '', only?: 'corrected'): string | string[] | undefined {
  if (!saved?.length || !reusable(q.label, company)) return undefined;
  const label = norm(q.label);
  const tokens = new Set(label.split(' '));
  const figures = (label.match(/\d+/g) || []).join();
  for (const exact of only ? [true] : [true, false]) {
    for (const s of saved) {
      if (only && !s.corrected) continue;
      const other = norm(s.label);
      if (exact ? other !== label : other === label) continue;
      if (!exact) {
        const words = new Set(other.split(' '));
        const shared = [...words].filter((w) => tokens.has(w)).length;
        if (Math.min(words.size, tokens.size) < 4 || shared / (words.size + tokens.size - shared) < 0.8) continue;
        if ((other.match(/\d+/g) || []).join() !== figures || NEGATED.test(s.label) !== NEGATED.test(q.label)) continue;
      }
      if (!isChoice(q) || !q.options.length) return Array.isArray(s.value) && !isChoice(q) ? s.value.join(', ') : s.value;
      const picks = [s.value].flat().map((v) => q.options.findIndex((o) => norm(o) === norm(v))).filter((i) => i >= 0);
      if (picks.length === [s.value].flat().length) return q.kind === 'checkboxes' ? picks.map((i) => q.options[i]) : q.options[picks[0]];
    }
  }
  return undefined;
}

/** Standing permission covers a privacy notice or "my answers are true", and nothing more. */
function routineAgreement(q: Question): string | undefined {
  const text = `${q.label} ${q.hint || ''}`;
  if (!ROUTINE.test(text) || NEVER_ACCEPT.test(text)) return undefined;
  if (q.kind === 'checkbox') return 'Yes';
  if (!isChoice(q)) return undefined;
  const agree = q.options.filter((o) => AGREE_OPTION.test(o.trim()) && !NEVER_ACCEPT.test(o));
  return agree.length === 1 ? agree[0] : undefined;
}

/** Decides one question: the profile first, then what the user answered before. `{ ask: true }` means "let the AI try from the resume". */
export function decide(q: Question, p: FillProfile, ctx: FillContext): Decision {
  const d = fromProfile(q, p, ctx);
  if (q.answered) return d;
  // What the user changed it to last time beats what Hirivo would say.
  const theirs = savedAnswer(q, p.saved, ctx.company, 'corrected');
  if (theirs?.length) return { fill: theirs, source: 'profile' };
  if ('fill' in d) return d;
  const before = savedAnswer(q, p.saved, ctx.company);
  return before?.length ? { fill: before, source: 'profile' } : d;
}

function fromProfile(q: Question, p: FillProfile, ctx: FillContext): Decision {
  if (q.answered) return { leave: 'Already filled' };
  if (SECRET.test(q.label)) return { leave: 'An ID, bank or password field: type this one yourself. Hirivo never keeps these.' };
  if (SENSITIVE.test(q.label)) {
    if (p.eeoDecline && isChoice(q)) {
      const i = q.options.findIndex((o) => DECLINE_OPTION.test(o));
      if (i >= 0 || q.kind === 'combobox') return { fill: i >= 0 ? q.options[i] : 'Decline to self-identify', source: 'profile' };
    }
    return { leave: 'Personal question: your choice to answer' };
  }
  if (p.acceptRoutine) {
    const agreed = routineAgreement(q);
    if (agreed) return { fill: agreed, source: 'profile' };
  }
  if (CONSENT.test(q.label) || (q.kind === 'checkbox' && (/\b(agree|accept|consent|confirm)\b/i.test(q.label) || NEVER_ACCEPT.test(q.label)))) return { leave: 'Read and accept this yourself' };
  if (isChoice(q) && isDialList(q)) {
    const code = dialAnswer(p, q);
    return code ? { fill: code, source: 'profile' } : { leave: 'Pick your phone’s country code.' };
  }
  for (const rule of RULES) {
    if (!rule.test.test(q.label) || rule.not?.test(q.label) || (rule.kinds && !rule.kinds.includes(q.kind))) continue;
    q.field = rule.field;
    const a = rule.answer(p, ctx, q);
    if (a && typeof a === 'object' && !Array.isArray(a)) return a;
    if (Array.isArray(a) ? a.length : has(a)) {
      const value = typeof a === 'string' && !isChoice(q) ? inUnits(q, a) : a!;
      return value.length ? { fill: value, source: 'profile' } : { leave: `Needs an exact date; you saved “${a}”.` };
    }
    // The rule knew what was asked but there's no saved answer: don't let the AI guess personal data.
    return { leave: 'Not saved in Hirivo yet (Settings → Profile or Answers).' };
  }
  return { ask: true };
}

// ---------- filling ----------

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function setNativeValue(element: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string) {
  const proto = Object.getPrototypeOf(element);
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  if (setter) setter.call(element, value);
  else element.value = value;
  element.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
  element.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
}

/** Text on its way in, for the user to watch: the page hears about it, but it isn't the final value yet. */
export function setTyping(el: HTMLInputElement | HTMLTextAreaElement, text: string) {
  if (el.isContentEditable || !('value' in el)) return;
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')?.set?.call(el, text);
  el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
}

function mark(el: HTMLElement, source: 'profile' | 'ai') {
  const target = (el.closest('[class*="select__control"]') as HTMLElement) || el;
  target.style.transition = 'box-shadow 0.3s ease';
  target.style.boxShadow = source === 'ai' ? '0 0 0 2px rgba(154, 90, 0, 0.55)' : '0 0 0 2px rgba(10, 113, 75, 0.45)';
  if (source === 'ai') target.setAttribute('title', 'Written by Hirivo from your resume. Read it before you submit.');
}

// Forms are usually filled in a background tab, where the browser moves the focus but tells nobody.
// Dropdowns open, close and reopen on those events, so they are sent when the browser won't.
const announce = (el: HTMLElement, type: 'focus' | 'blur') => {
  if (el.ownerDocument.hasFocus()) return;
  el.dispatchEvent(new FocusEvent(type));
  el.dispatchEvent(new FocusEvent(type === 'focus' ? 'focusin' : 'focusout', { bubbles: true, composed: true }));
};
const focusOn = (el: HTMLElement) => {
  el.focus();
  announce(el, 'focus');
};
const leaveField = (el: HTMLElement) => {
  el.blur();
  announce(el, 'blur');
};

const click = (el: HTMLElement) => {
  const pointer = (type: string) => typeof PointerEvent !== 'undefined' && el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, button: 0, pointerType: 'mouse' }));
  pointer('pointerdown');
  el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, composed: true }));
  pointer('pointerup');
  for (const type of ['mouseup', 'click']) el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, composed: true }));
};

/** Real inputs take a plain click; ARIA widgets listen for the whole pointer sequence. */
const press = (el: HTMLElement) => (el.tagName === 'INPUT' ? el.click() : click(el));

function typeRichText(el: HTMLElement, text: string) {
  el.focus();
  const doc = el.ownerDocument;
  doc.getSelection?.()?.selectAllChildren?.(el);
  // insertText goes through the editor's own input handling, as typing does.
  if (!(typeof doc.execCommand === 'function' && doc.execCommand('insertText', false, text))) {
    el.textContent = text;
    el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
  }
}

function listOptions(input: HTMLElement): HTMLElement[] {
  const listId = input.getAttribute('aria-controls') || input.getAttribute('aria-owns');
  const list = (listId && (byId(input, listId) || document.getElementById(listId))) || input.closest('[class*="container"], [class*="shell"]')?.parentElement || document;
  const scoped = Array.from(list.querySelectorAll<HTMLElement>('[role="option"], [class*="select__option"], [class*="-option"]')).filter((o) => textOf(o));
  return scoped.length ? scoped : Array.from(document.querySelectorAll<HTMLElement>('[role="option"], [class*="select__option"]')).filter((o) => textOf(o));
}

function typeaheadOptions(input: HTMLElement): HTMLElement[] {
  const scope = input.closest('li, [class*="field"], [class*="question"], [class*="inputContainer"]') || input.parentElement;
  const near = Array.from(scope?.querySelectorAll<HTMLElement>('[class*="dropdown-results"] > *, [role="option"], [role="listbox"] > *') || []).filter((o) => textOf(o));
  return near.length ? near : listOptions(input).filter((o) => !o.closest('[class*="select__menu"]'));
}

/** Opens a React dropdown and returns its option texts (then closes it). */
export async function readComboboxOptions(q: Question): Promise<string[]> {
  const input = q.els[0];
  const control = (input.closest('[class*="select__control"]') as HTMLElement) || input;
  focusOn(input);
  click(control);
  await sleep(250);
  const texts = listOptions(input).map((o) => textOf(o)).slice(0, 400);
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  leaveField(input);
  await sleep(80);
  return texts;
}

/**
 * Which suggestion is the user's own city: the same name (or its other name: Bangalore, Bengaluru),
 * in their state or country when several share it. Never just the first in the list.
 */
export function pickPlace(options: string[], place: NonNullable<Question['place']>): number {
  const opts = options.map(norm);
  const names = place.names.map(norm).filter(Boolean);
  const same = opts.flatMap((o, i) => (names.some((n) => o === n || o.startsWith(`${n} `)) ? [i] : []));
  const near = same.length ? same : opts.flatMap((o, i) => (names.some((n) => ` ${o} `.includes(` ${n} `)) ? [i] : []));
  const here = near.filter((i) => place.within.some((w) => opts[i].includes(norm(w))));
  if (here.length) return here[0];
  // "Paris, Texas" for someone in France: the list names places, and none is theirs.
  return near.length && (!place.within.length || !/,/.test(options[near[0]])) ? near[0] : -1;
}

/** Types into a box that looks things up, waits for its answer and says which one to take. */
async function searchFor(input: HTMLInputElement, q: Question, value: string, read: () => HTMLElement[]): Promise<HTMLElement | undefined> {
  for (const [n, text] of (q.place?.names || [value]).slice(0, 3).entries()) {
    setNativeValue(input, text);
    for (const type of ['keydown', 'keyup']) input.dispatchEvent(new KeyboardEvent(type, { key: text.slice(-1), bubbles: true }));
    // The site asks its own server: usually under a second, sometimes a few.
    for (let t = 0; t < (n ? 5 : 14); t++) {
      await sleep(250);
      const options = read();
      const texts = options.map((o) => textOf(o));
      const i = q.place ? pickPlace(texts, q.place) : pickOption(texts, value);
      if (i >= 0) return options[i];
      if (options.length && t > 7) break; // it answered, and this isn't there
    }
  }
  return undefined;
}

/** Fills one question. Returns false when the value didn't fit any option. */
export async function fillQuestion(q: Question, value: string | string[], source: 'profile' | 'ai'): Promise<boolean> {
  const first = Array.isArray(value) ? value[0] : value;
  switch (q.kind) {
    case 'text':
    case 'textarea': {
      const el = q.els[0] as HTMLInputElement | HTMLTextAreaElement;
      let text = Array.isArray(value) ? value.join(', ') : value;
      if (q.maxLength && text.length > q.maxLength) text = text.slice(0, q.maxLength);
      if (/^(date|month|number)$/.test(q.inputType)) text = inUnits(q, text);
      if (!text) return false;
      if (q.inputType === 'richtext') typeRichText(el, text);
      else setNativeValue(el, text);
      el.dispatchEvent(new Event('blur', { bubbles: true }));
      mark(el, source);
      return true;
    }
    case 'select': {
      const sel = q.els[0] as HTMLSelectElement;
      const opts = Array.from(sel.options).filter((o) => !PLACEHOLDER_OPTION.test(clean(o.text)));
      const i = pickOption(opts.map((o) => clean(o.text)), first);
      if (i < 0) return false;
      setNativeValue(sel, opts[i].value);
      mark(sel, source);
      return true;
    }
    case 'radio': {
      const i = pickOption(q.options, first);
      if (i < 0) return false;
      const radio = q.els[i] as HTMLInputElement;
      if (!isOn(radio)) press(radio);
      mark(radio.closest('label') || radio.parentElement || radio, source);
      return true;
    }
    case 'checkboxes': {
      const wanted = (Array.isArray(value) ? value : value.split(/\s*,\s*/)).map((v) => pickOption(q.options, v)).filter((i) => i >= 0);
      if (!wanted.length) return false;
      for (const i of new Set(wanted)) {
        const box = q.els[i] as HTMLInputElement;
        if (!isOn(box)) press(box);
        mark(box.closest('label') || box.parentElement || box, source);
      }
      return true;
    }
    case 'checkbox': {
      if (!YES.test(first)) return true; // "No" for a lone checkbox means leave it unticked
      const box = q.els[0] as HTMLInputElement;
      if (!isOn(box)) press(box);
      mark(box.parentElement || box, source);
      return true;
    }
    case 'yesno': {
      const i = pickOption(['Yes', 'No'], first);
      if (i < 0) return false;
      click(q.els[i]);
      mark(q.els[i].parentElement || q.els[i], source);
      return true;
    }
    case 'listbox': {
      const button = q.els[0];
      click(button);
      await sleep(250);
      const options = listOptions(button);
      const i = pickOption(options.map((o) => textOf(o)), first);
      if (i < 0) {
        (document.activeElement || button).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        return false;
      }
      click(options[i]);
      await sleep(120);
      mark(button, source);
      return true;
    }
    case 'combobox': {
      const input = q.els[0] as HTMLInputElement;
      const control = (input.closest('[class*="select__control"]') as HTMLElement) || input;
      focusOn(input);
      click(control);
      await sleep(200);
      const options = listOptions(input);
      const i = q.place ? pickPlace(options.map((o) => textOf(o)), q.place) : pickOption(options.map((o) => textOf(o)), first);
      // Nothing listed until something is typed: a search box, such as Greenhouse's city.
      const option = options[i] || (options.length ? undefined : await searchFor(input, q, first, () => listOptions(input)));
      if (!option) {
        setNativeValue(input, '');
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        return false;
      }
      click(option);
      await sleep(100);
      leaveField(input);
      mark(input, source);
      return true;
    }
    case 'typeahead': {
      const input = q.els[0] as HTMLInputElement;
      focusOn(input);
      const option = await searchFor(input, q, first, () => typeaheadOptions(input));
      if (option) {
        click(option);
        await sleep(150);
      } else if (typeaheadOptions(input).length) {
        // It has suggestions and none is right. Picking one anyway would be a wrong answer.
        setNativeValue(input, '');
        return false;
      } else setNativeValue(input, first); // no suggestions at all: a plain box after all
      mark(input, source);
      return true;
    }
  }
}

const buttonText = (b: HTMLElement) => ((b as HTMLInputElement).value || b.innerText || b.textContent || b.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim();
const usable = (b: HTMLElement) => !(b as HTMLButtonElement).disabled && b.getAttribute('aria-disabled') !== 'true' && shown(b);
const buttonsIn = (root: ParentNode, selector = 'button, input[type="submit"], input[type="button"], [role="button"]') => rootsIn(root).flatMap((r) => Array.from(r.querySelectorAll<HTMLElement>(selector))).filter(usable);
const ELSEWHERE = 'nav, [class*="cookie" i], [id*="cookie" i], [class*="carousel" i], [class*="slider" i], [class*="pagination" i], [class*="newsletter" i]';

/** Whether a button belongs to the same form as the questions, not to a banner or a slideshow. */
function besideQuestions(b: HTMLElement): boolean {
  if (b.closest(ELSEWHERE)) return false;
  const form = b.closest('form');
  if (form) return !!form.querySelector('input:not([type="hidden"]), select, textarea, [role="radio"], [role="combobox"]');
  let node: HTMLElement | null = b.parentElement;
  for (let depth = 0; node && depth < 8; depth++, node = node.parentElement) if (rootsIn(node).some((r) => r.querySelector('input:not([type="hidden"]):not([type="search"]), select, textarea'))) return true;
  return false;
}

/** The form's own Submit button (never anything that just navigates). */
export function findSubmitButton(root: ParentNode = document): HTMLElement | undefined {
  const all = buttonsIn(root);
  const candidates = all.filter((b) => /^(submit( (your |my |the )?application)?( now)?|apply( now)?|send( my| your)? application|complete( my| your)? application|submit (?:&|and) apply|submit form)$/i.test(buttonText(b)));
  // "Send" and "Finish" only count as the button that submits a form with questions in it.
  const plain = all.filter((b) => (b as HTMLButtonElement).type === 'submit' && /^(send|finish|done|apply for (?:this|the) (?:job|role|position|internship))$/i.test(buttonText(b)) && b.closest('form') && besideQuestions(b));
  return candidates.find((b) => (b as HTMLButtonElement).type === 'submit') || candidates[candidates.length - 1] || plain[0];
}

/** The button that moves a multi-step form on. */
export function findNextButton(root: ParentNode = document): HTMLElement | undefined {
  return buttonsIn(root).find(
    (b) => /^(?:(?:save|submit) (?:and|&) )?(?:next|continue|proceed|review)(?: step| page)?(?: to (?:the )?(?:next step|review|application|questions?))?(?: (?:my |your )?application)?\s*[›→>»]*$/i.test(buttonText(b)) && besideQuestions(b)
  );
}

/** On a job page without its form showing yet: the control that opens it. */
export function findApplyControl(root: ParentNode = document): HTMLElement | undefined {
  return buttonsIn(root, 'a[href], button, [role="button"]').find((b) => /^(?:apply(?: now| here| online| today)?|apply (?:for|to) (?:this|the) (?:job|role|position|internship|opening)|start (?:your |my )?application|i['’]?m interested)\s*[›→>»↗]*$/i.test(buttonText(b)) && !b.closest(ELSEWHERE));
}

// ---------- what the form says is wrong ----------

/** The form's complaint about one question, after it refused to move on. */
export function problemWith(q: Question): string | undefined {
  const el = q.els[0] as HTMLInputElement;
  if (!el?.isConnected) return undefined;
  const linked = [el.getAttribute('aria-errormessage'), ...(el.getAttribute('aria-describedby') || '').split(/\s+/)].map((id) => byId(el, id || '')).find((n) => n && (/error|invalid/i.test(`${n.id} ${n.className}`) || n.getAttribute('role') === 'alert') && textOf(n));
  if (linked) return textOf(linked);
  let node: HTMLElement | null = el.parentElement;
  for (let depth = 0; node && depth < 5; depth++, node = node.parentElement) {
    const others = Array.from(node.querySelectorAll<HTMLElement>('input, select, textarea')).filter((c) => !hidden(c) && !SKIP_TYPES.test((c as HTMLInputElement).type || '') && !q.els.includes(c));
    if (others.length) break;
    const said = Array.from(node.querySelectorAll<HTMLElement>('[class*="error" i], [class*="invalid-feedback" i], [role="alert"]')).find((e) => !q.els.includes(e) && !e.querySelector('input, select, textarea') && shown(e) && textOf(e) && textOf(e).length < 200);
    if (said) return textOf(said);
  }
  if (el.validity && !el.validity.valid) return el.validationMessage || 'Not accepted';
  return q.els.some((e) => e.getAttribute('aria-invalid') === 'true') ? 'Not accepted' : undefined;
}

/** Fixes that need no thinking: a phone number, link or length in the shape the form asked for. */
export function reformat(q: Question, value: string, problem: string): string | undefined {
  const about = `${q.label} ${problem} ${q.inputType}`.toLowerCase();
  const limit = Number(problem.match(/(\d{2,5})\s*(?:characters?|chars?)/i)?.[1]);
  if (limit && value.length > limit) return value.slice(0, limit).replace(/\s+\S*$/, '');
  if (/phone|mobile|contact n|\btel\b|whatsapp/.test(about)) {
    const digits = value.replace(/\D/g, '');
    const next = /country code|\+/.test(problem) ? `+${digits}` : digits.slice(-10);
    return next !== value ? next : undefined;
  }
  if (/\burl\b|link|website|https?/.test(about) && /^[\w.-]+\.[a-z]{2,}/i.test(value)) return `https://${value}`;
  if (/number|numeric|digits/.test(problem.toLowerCase()) && /\d/.test(value)) {
    const n = value.match(/\d+(?:\.\d+)?/)![0];
    return n !== value ? n : undefined;
  }
  return undefined;
}

// ---------- reading back what the user typed ----------

/** What a question holds now, in words (option texts for choices). Undefined when it's empty. */
export function currentAnswer(q: Question): string | string[] | undefined {
  const el = q.els[0] as HTMLInputElement;
  switch (q.kind) {
    case 'text':
    case 'textarea':
    case 'typeahead':
      return (q.inputType === 'richtext' ? textOf(el) : el.value?.trim()) || undefined;
    case 'select': {
      const text = clean((el as unknown as HTMLSelectElement).selectedOptions[0]?.text);
      return PLACEHOLDER_OPTION.test(text) ? undefined : text;
    }
    case 'radio':
    case 'checkboxes': {
      const on = q.options.filter((_, i) => q.els[i] && isOn(q.els[i]));
      return on.length ? (q.kind === 'radio' ? on[0] : on) : undefined;
    }
    case 'checkbox':
      return isOn(el) ? 'Yes' : undefined;
    case 'yesno': {
      const i = q.els.findIndex((b) => isOn(b) || /(^|[\s_-])(active|selected)([\s_-]|$)/i.test(b.className));
      return i >= 0 ? q.options[i] : undefined;
    }
    case 'combobox': {
      const picked = Array.from(shellOf(el)?.querySelectorAll('[class*="single-value"], [class*="multi-value__label"]') || []).map(textOf).filter(Boolean);
      return picked.length ? (picked.length === 1 ? picked[0] : picked) : undefined;
    }
    case 'listbox': {
      const text = textOf(el);
      return !text || el.hasAttribute('data-placeholder') || PLACEHOLDER_OPTION.test(text) || text === q.label ? undefined : text;
    }
  }
}
