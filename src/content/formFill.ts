// Helpers for ATS application pages: field descriptions, resume attachment and the success-page
// check. Imported only by the content script (keeps content.js self-contained).

type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

export const SUCCESS_TEXT =
  /thank(?:s| you) for (?:applying|your application|submitting your application)|(?:your )?application (?:has been |was |is )?(?:successfully )?(?:submitted|received|sent|complete\b)|we(?:'ve|’ve| have) (?:successfully )?received your application|successfully applied/i;

export function describe(el: Field): string {
  const id = el.id;
  const byFor = id ? document.querySelector(`label[for="${CSS.escape(id)}"]`)?.textContent : '';
  const wrapping = el.closest('label')?.textContent;
  const labelledBy = (el.getAttribute('aria-labelledby') || '')
    .split(/\s+/)
    .map((ref) => (ref ? document.getElementById(ref)?.textContent : ''))
    .join(' ');
  // A wrapper's label only counts when that wrapper holds this one field; section wrappers
  // label many fields and would mislabel all of them.
  let group = '';
  if (!byFor && !wrapping && !labelledBy.trim()) {
    const box = el.closest('.field, .application-question, [class*="field"], [class*="question"]');
    if (box && box.querySelectorAll('input:not([type="hidden"]), textarea, select').length === 1) {
      group = box.querySelector('label, legend')?.textContent || '';
    }
  }
  // Workday and other React-heavy systems label fields with test ids like "legalNameSection_firstName".
  const automation = (el.getAttribute('data-automation-id') || el.getAttribute('data-testid') || '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ');
  return [el.name, id, el.getAttribute('placeholder'), el.getAttribute('aria-label'), el.getAttribute('autocomplete'), automation, byFor, wrapping, labelledBy, group]
    .filter(Boolean)
    .join(' ')
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

export function base64ToFile(b64: string, name: string, type: string): File {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new File([bytes], name, { type });
}

const isCover = (i: HTMLInputElement) => /cover/.test(`${describe(i)} ${i.closest('div')?.textContent?.slice(0, 200).toLowerCase() || ''}`) && !/resume|curriculum/.test(describe(i));

/** The empty upload box for a cover letter, if the form has one. */
export const coverLetterInput = (inputs: HTMLInputElement[]) => inputs.find((i) => isCover(i) && !i.files?.length);

export function putFile(target: HTMLInputElement, file: File) {
  const transfer = new DataTransfer();
  transfer.items.add(file);
  target.files = transfer.files;
  target.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
  target.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
}

/** The element and everything around it, out through web components. */
function around(el: Element): Element[] {
  const path: Element[] = [];
  for (let n: Node | null = el; n && path.length < 14; n = n.parentNode || (n as ShadowRoot).host || null) if (n instanceof Element) path.push(n);
  return path;
}

/** What the page says about one upload box: its own names, and the part of the page that belongs to it alone. */
function boxText(input: HTMLInputElement, inputs: HTMLInputElement[]): string {
  const others = new Set(inputs.filter((i) => i !== input).flatMap(around));
  const own = around(input).filter((e) => !others.has(e) && !/^(form|body|html)$/i.test(e.tagName));
  return `${describe(input)} ${own.map((e) => `${e.tagName.replace(/-/g, ' ')} ${(e.textContent || '').slice(0, 200)}`).join(' ')}`.toLowerCase();
}

const RESUME = /\bresum[eé]|\bcv\b|curriculum/;
const OTHER_FILE = /cover|photo|picture|image|avatar|portfolio|transcript|certificate|work sample|marksheet/;
/** "Apply with resume" and "Autofill from resume" boxes read the file to fill the form, over what is already there. */
const READS_FILE = /autofill|auto-fill|apply with|easy apply|pre-?fill|parse/;
const onlyPictures = (i: HTMLInputElement) => !!i.accept && i.accept.split(',').every((t) => /^\s*(?:image\/|\.(?:bmp|gif|jfif|jpe?g|png|tiff?|webp|heic|svg)\s*$)/i.test(t));

/** The box a resume goes in, if the form has one. */
export function resumeInput(inputs = Array.from(document.querySelectorAll<HTMLInputElement>('input[type="file"]'))): HTMLInputElement | undefined {
  const boxes = inputs.filter((i) => !onlyPictures(i)).map((i) => ({ i, name: describe(i), text: boxText(i, inputs) }));
  const named = boxes.filter((b) => (RESUME.test(b.name) && !/cover/.test(b.name)) || (RESUME.test(b.text) && !OTHER_FILE.test(b.name)));
  const best = named.find((b) => RESUME.test(b.name) && !READS_FILE.test(b.text)) || named.find((b) => !READS_FILE.test(b.text)) || named[0];
  return best?.i || (boxes.length === 1 && !OTHER_FILE.test(boxes[0].name) ? boxes[0].i : undefined);
}

export function attachResume(file: File, inputs?: HTMLInputElement[]): boolean {
  const target = resumeInput(inputs);
  if (!target || (target.files && target.files.length > 0)) return false;
  putFile(target, file);
  return true;
}
