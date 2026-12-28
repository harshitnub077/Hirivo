// @vitest-environment jsdom
// A whole application, start to finish: questions that appear because of an answer, forms with
// steps, web components, a form that refuses an answer, and what Hirivo must leave alone.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { answersNow, answersToRemember, applyThrough, emptyReport, fillPage, readJobPage, type FillInput, type Report } from '../../src/content/fillRun';
import { currentAnswer, decide, findApplyControl, findNextButton, findQuestions, findSubmitButton, inUnits, reformat, reusable, savedAnswer, type Question } from '../../src/content/formEngine';
import { buildFillProfile, fillJobContext } from '../../src/services/formAutofill';
import type { AskRequest, AskResponse } from '../../src/content/profileTypes';
import type { UserSettings } from '../../src/db';

const settings = { userFullName: 'Aarav Mehta', userEmail: 'aarav@example.com', userPhone: '+91 98765 43210', preferredLocation: 'Bengaluru, Karnataka', country: 'India', graduationYear: '2028', degree: 'B.Tech, Computer Science', githubUrl: 'github.com/aarav', earliestStart: '2 weeks' } as unknown as UserSettings;
const profile = (over = {}) => ({ ...buildFillProfile(settings, 'built a rag pipeline in python', new Date(2026, 9, 1)), ...over });
const input = (over: Partial<FillInput> = {}, answers: (r: AskRequest) => AskResponse['answers'] = () => ({})): FillInput & { asked: AskRequest[] } => {
  const asked: AskRequest[] = [];
  return {
    asked,
    profile: profile(),
    ctx: { ...fillJobContext(settings, ''), company: 'Acme' },
    job: { title: 'AI Intern', company: 'Acme', location: '', description: 'Build RAG systems.' },
    helpers: { ask: async (r) => (asked.push(r), { answers: answers(r) }), resume: async () => undefined, coverLetter: async () => undefined, changed: () => undefined },
    ...over,
  };
};
const $ = <T extends HTMLElement = HTMLInputElement>(s: string) => document.querySelector(s) as T;
const page = (html: string) => void (document.body.innerHTML = html);
const field = (id: string, label: string, attrs = '') => `<div class="field"><label for="${id}">${label}</label><input id="${id}" ${attrs}></div>`;
/** Runs something that waits on the page, without waiting for real. */
async function run<T>(work: Promise<T>): Promise<T> {
  let done = false;
  work.finally(() => (done = true)).catch(() => undefined);
  while (!done) await vi.advanceTimersByTimeAsync(200);
  return work;
}
const apply = (i: FillInput, opts: Partial<Parameters<typeof applyThrough>[1]> = {}) => run(applyThrough(i, { submit: true, presses: 2, report: emptyReport(), ...opts }));
const Q = (label: string, kind: Question['kind'] = 'text', options: string[] = [], inputType = 'text'): Question => ({ id: label, kind, label, required: true, options, inputType, answered: false, els: [] });

beforeEach(() => {
  vi.useFakeTimers();
  document.title = 'AI Intern at Acme';
});
afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = '';
  document.head.innerHTML = '';
});

describe('reading the whole page', () => {
  it('uses the full posting the site publishes for search engines', () => {
    document.title = 'Careers';
    document.head.innerHTML = `<script type="application/ld+json">${JSON.stringify({ '@graph': [{ '@type': 'JobPosting', title: 'ML Intern', hiringOrganization: { name: 'Kettle' }, description: '<p>Train small models.</p><p>Python needed.</p>' }] })}</script>`;
    page('<div class="description">Short line</div>');
    expect(readJobPage()).toMatchObject({ title: 'ML Intern', company: 'Kettle', description: 'Train small models.\nPython needed.' });
  });
  it('sees into web components, and takes their label', () => {
    page('<form><x-input label="Email" required></x-input></form>');
    $('x-input').attachShadow({ mode: 'open' }).innerHTML = '<div><input type="text"></div>';
    expect(findQuestions()).toMatchObject([{ kind: 'text', label: 'Email', required: true }]);
  });
  it('reads ARIA radios, checkboxes, dropdown buttons and rich-text boxes', () => {
    page(`<div role="radiogroup" aria-label="Are you a student?"><button role="radio" aria-checked="false">Yes</button><button role="radio" aria-checked="false">No</button></div>
      <div><label id="l1">Experience level</label><button aria-haspopup="listbox" aria-labelledby="l1">Select…</button></div>
      <div><label id="l2">About you</label><div contenteditable="true" aria-labelledby="l2"></div></div>`);
    expect(findQuestions().map((q) => [q.kind, q.label, q.answered])).toEqual([['radio', 'Are you a student?', false], ['listbox', 'Experience level', false], ['textarea', 'About you', false]]);
  });
  it('knows a starred label means required, and reads the small print', () => {
    page(`${field('a', 'Full name *')}<div><label for="b">Essay</label><textarea id="b" aria-describedby="h"></textarea><p id="h">Max 200 words</p></div>`);
    expect(findQuestions()).toMatchObject([{ required: true }, { required: false, hint: 'Max 200 words' }]);
  });
});

describe('filling the whole page', () => {
  it('answers a question that only appears because of an earlier answer', async () => {
    page(`<form>${field('n', 'Full name')}<div id="more"></div></form>`);
    $('#n').addEventListener('change', () => ($('#more').innerHTML = field('e', 'Email')));
    const report = emptyReport();
    await run(fillPage(report, input(), { withAi: false }));
    expect([$('#n').value, $('#e').value]).toEqual(['Aarav Mehta', 'aarav@example.com']);
    expect(report.profile.map((i) => i.q.label)).toEqual(['Full name', 'Email']);
  });
  it('turns “2 weeks” into the date a calendar field needs', () => {
    const inTwoWeeks = new Date(Date.now() + 14 * 86_400_000);
    expect(inUnits({ label: 'Start date', inputType: 'date' }, '2 weeks')).toBe(`${inTwoWeeks.getFullYear()}-${String(inTwoWeeks.getMonth() + 1).padStart(2, '0')}-${String(inTwoWeeks.getDate()).padStart(2, '0')}`);
    expect(inUnits({ label: 'Start date', inputType: 'date' }, 'After exams')).toBe('');
  });
});

describe('a form with steps', () => {
  const steps = (last = '') => {
    const show = (i: number) => {
      page(`<form onsubmit="return false">${[`<h2>You</h2>${field('n', 'Full name *')}${field('e', 'Email *')}${field('p', 'Phone')}<button type="button" id="next">Next</button>`, `<h2>Links</h2>${field('g', 'GitHub')}${last}<button type="submit" id="send">Submit application</button>`][i]}</form>`);
      document.querySelector('#next')?.addEventListener('click', () => show(1));
      document.querySelector('#send')?.addEventListener('click', () => page('<h1>Thank you for applying</h1>'));
    };
    show(0);
  };
  it('goes through every step and submits once at the end', async () => {
    steps();
    const pressed = vi.fn(async () => true);
    const r = await apply(input(), { pressing: pressed });
    expect(r).toMatchObject({ status: 'submitted', filled: 4 });
    expect(pressed).toHaveBeenCalledTimes(1);
  });
  it('stops before Submit when submitting is off', async () => {
    steps();
    expect(await apply(input(), { submit: false })).toMatchObject({ status: 'ready' });
    expect($('#g').value).toBe('github.com/aarav');
  });
  it('stops for a required question only the user can answer', async () => {
    steps(field('a', 'Aadhaar number *'));
    const r = await apply(input());
    expect(r).toMatchObject({ status: 'needs-you', needs: 'Answer 1 required question, then press Submit' });
    expect($('#a').value).toBe('');
  });
});

describe('when the form refuses an answer', () => {
  const form = (check: () => string | undefined) => {
    page(`<form onsubmit="return false">${field('n', 'Full name')}${field('e', 'Email')}${field('t', 'Phone')}<div class="field"><label for="w">Why RAG?</label><textarea id="w"></textarea><p class="error" id="err"></p></div><button type="submit">Submit application</button></form>`);
    $('button').addEventListener('click', () => {
      const problem = check();
      if (problem) $('#err').textContent = problem;
      else page('<h1>Your application has been submitted</h1>');
    });
  };
  it('asks again with the form’s own words, then submits', async () => {
    form(() => ($<HTMLTextAreaElement>('#w').value.length > 20 ? undefined : 'Please write at least 20 characters'));
    const i = input({}, (r) => ({ [r.questions[0].id]: r.questions[0].problem ? 'Because answers need sources you can check.' : 'Sources.' }));
    const r = await apply(i);
    expect(r.status).toBe('submitted');
    expect(i.asked[1].questions[0]).toMatchObject({ previous: 'Sources.', problem: 'Please write at least 20 characters' });
  });
  it('never presses Submit more than allowed', async () => {
    let presses = 0;
    form(() => (presses++, 'Not good enough'));
    const r = await apply(input({}, (q) => ({ [q.questions[0].id]: `Answer ${presses}` })));
    expect(r.status).toBe('needs-you');
    expect(r.needs).toMatch(/Not good enough/);
    expect(presses).toBe(2);
  });
  it('fixes the shape of a phone number or link without any AI', () => {
    expect(reformat(Q('Phone'), '+91 98765 43210', 'Enter a 10 digit number')).toBe('9876543210');
    expect(reformat(Q('GitHub URL'), 'github.com/aarav', 'Enter a valid URL')).toBe('https://github.com/aarav');
    expect(reformat(Q('Bio'), 'one two three', 'Maximum 10 characters')).toBe('one two');
    expect(reformat(Q('City'), 'Bengaluru', 'Not accepted')).toBeUndefined();
  });
});

describe('getting to the form', () => {
  it('follows the job page’s Apply link, and a form in another site’s frame', async () => {
    page('<h1>AI Intern</h1><nav><a href="https://acme.dev/apply">Apply</a></nav><a id="x" href="https://jobs.lever.co/acme/1/apply">Apply now</a>');
    expect(await apply(input())).toMatchObject({ status: 'follow', url: 'https://jobs.lever.co/acme/1/apply' });
    page('<iframe src="https://boards.greenhouse.io/embed/job_app?for=acme&token=1"></iframe>');
    expect(await apply(input())).toMatchObject({ status: 'follow', url: 'https://boards.greenhouse.io/embed/job_app?for=acme&token=1' });
  });
  it('leaves an account wall to the user', async () => {
    page('<form><input type="email"><input type="password"></form>');
    expect((await apply(input())).needs).toMatch(/Sign in or create an account/);
  });
  it('doesn’t mistake banners and slideshows for the form’s buttons', () => {
    page(`<div class="cookie-banner"><button>Continue</button></div><div class="carousel"><button>Next</button></div><form>${field('n', 'Name')}<button type="button">Save and continue</button></form>`);
    expect(findNextButton()?.textContent).toBe('Save and continue');
    expect(findSubmitButton()).toBeUndefined();
    page('<a href="/x">Apply with LinkedIn</a><button>Apply filters</button>');
    expect(findApplyControl()).toBeUndefined();
  });
});

describe('agreements and private numbers', () => {
  const box = (label: string) => Q(label, 'checkbox', ['Yes'], 'checkbox');
  const ctx = { ...fillJobContext(settings, ''), company: 'Acme' };
  const allowed = profile({ acceptRoutine: true });
  it('ticks nothing without standing permission', () => {
    expect(decide(box('I have read the privacy notice'), profile(), ctx)).toHaveProperty('leave');
  });
  it('with it, accepts a privacy notice and “my answers are true”, and nothing else', () => {
    for (const ok of ['I have read and accept the Privacy Notice', 'I certify that the information provided is true and complete', 'I consent to the processing of my personal data for this application']) expect(decide(box(ok), allowed, ctx)).toMatchObject({ fill: 'Yes' });
    for (const no of ['I agree to binding arbitration and the privacy policy', 'I consent to a background check', 'I agree to the terms and conditions', 'Send me marketing emails; see our privacy policy', 'Keep my data for future opportunities', 'I accept the training bond and confirm my details are true']) expect(decide(box(no), allowed, ctx)).toHaveProperty('leave');
    expect(decide(Q('Privacy policy', 'select', ['I acknowledge', 'I do not agree']), allowed, ctx)).toMatchObject({ fill: 'I acknowledge' });
  });
  it('never types or sends an ID, bank or passport number anywhere', () => {
    for (const label of ['Aadhaar Number', 'PAN number', 'Bank account number', 'Passport number', 'Social Security Number']) {
      expect(decide(Q(label), allowed, ctx)).toHaveProperty('leave');
      expect(reusable(label)).toBe(false);
    }
  });
});

describe('remembering answers', () => {
  const saved = [{ label: 'What is your T-shirt size?', value: 'M' }, { label: 'Do you have your own laptop for work?', value: 'Yes' }, { label: 'Can you work 40 hours a week during term?', value: 'No' }];
  it('reuses an answer for the same question, or nearly the same', () => {
    expect(savedAnswer(Q('What is your T-Shirt size'), saved)).toBe('M');
    expect(savedAnswer(Q('Do you have your own laptop for the work?', 'radio', ['Yes', 'No']), saved)).toBe('Yes');
    expect(savedAnswer(Q('Can you work 20 hours a week during term?'), saved)).toBeUndefined();
    expect(savedAnswer(Q('Do you not have your own laptop for work?'), saved)).toBeUndefined();
    expect(savedAnswer(Q('What is your T-shirt size?', 'select', ['Small', 'Large']), saved)).toBeUndefined();
  });
  it('keeps what the user typed, except private, agreed-to or job-specific answers', async () => {
    page(`<form>${field('s', 'T-shirt size')}${field('g', 'Gender')}${field('w', 'Why do you want to join us?')}${field('v', 'Do you need visa sponsorship?')}</form>`);
    const report: Report = { ...emptyReport(), left: findQuestions().map((q) => ({ q })) };
    document.querySelectorAll('input').forEach((i) => (i.value = 'x'));
    expect(answersToRemember(report, 'Acme', () => true, new Map())).toEqual([{ label: 'T-shirt size', value: 'x' }]);
    expect(answersToRemember(report, 'Acme', () => false, new Map())).toEqual([]); // the site filled it, not the user
    expect(reusable('What do you know about Acme?', 'Acme')).toBe(false);
  });
  it('learns corrections, profile details and how the user writes', () => {
    page(`<form>${field('n', 'Notice period')}${field('c', 'Current location')}${field('t', 'T-shirt size')}<label for="w">Why do you want to join us?</label><textarea id="w"></textarea></form>`);
    const [notice, , shirt] = findQuestions();
    $('#n').value = 'Immediately';
    $('#t').value = 'M';
    const report: Report = { ...emptyReport(), profile: [{ q: notice }, { q: shirt }] };
    const before = answersNow();
    $('#n').value = '15 days';
    $('#c').value = 'Pune, India';
    const why = 'I spent last summer building a search tool for our library, and your work on search is the closest thing to it I have found.';
    $('#w').value = why;
    expect(answersToRemember(report, 'Acme', () => true, before)).toEqual([
      { label: 'Notice period', value: '15 days', corrected: true, field: 'noticePeriod' },
      { label: 'Current location', value: 'Pune, India', field: 'preferredLocation' },
      { label: 'Why do you want to join us?', value: why, example: 'Acme' },
    ]);
  });
  it('sends exactly what the user approved, and nothing while a required answer is missing', async () => {
    const form = (extra = '') => page(`<form onsubmit="return false">${field('n', 'Full name')}${field('e', 'Email')}<label for="h">Hours a week you can work *</label><input id="h" required>${extra}<button type="submit">Submit application</button></form>`);
    form();
    let sent = 0;
    $('button').addEventListener('click', () => (sent++, (document.body.innerHTML = '<p>Thank you for applying</p>')));
    const i = input();
    const report = emptyReport();
    const once = { submit: true, approved: true, presses: 2, report };
    $('#n').value = 'My own spelling';
    expect(await apply(i, once)).toMatchObject({ status: 'needs-you' });
    expect(sent).toBe(0);
    $('#h').value = '20';
    expect(await apply(i, once)).toMatchObject({ status: 'submitted' });
    expect(sent).toBe(1);
  });
  it('reads back what is chosen', () => {
    page('<select id="s"><option value="">Select</option><option value="1" selected>Two years</option></select><label><input type="radio" name="r" checked>Yes</label><label><input type="radio" name="r">No</label>');
    expect(findQuestions().map(currentAnswer)).toEqual(['Two years', 'Yes']);
  });
});

describe('the resume', () => {
  const cv = () => new File(['x'], 'cv.pdf', { type: 'application/pdf' });
  const send = '<button type="submit" onclick="document.body.dataset.sent=1;document.body.textContent=\'Thank you for applying\';return false">Submit application</button>';
  const three = `<form>${field('n', 'Full name')}
    <section><h3>Easy apply</h3><p>Apply with resume</p><div><input type="file" id="reads"></div></section>
    <section><div><input type="file" id="face" accept=".jpg,.png" aria-label="Upload profile image"></div></section>
    <section><h3>Resume</h3><div><input type="file" id="real"></div></section>${send}</form>`;
  // jsdom has no DataTransfer, and its files can only be set by hand.
  beforeEach(() => {
    delete document.body.dataset.sent;
    vi.stubGlobal('DataTransfer', class { files: File[] = []; items = { add: (f: File) => this.files.push(f) }; });
    vi.spyOn(HTMLInputElement.prototype, 'files', 'set').mockImplementation(function (this: HTMLInputElement, f) { this.dataset.file = (f as any)[0]?.name; });
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('goes in the resume box, not the photo box or the one that reads it to fill the form', async () => {
    page(three);
    expect(await apply(input({ helpers: { ...input().helpers, resume: async () => cv() } }))).toMatchObject({ status: 'submitted' });
    expect(document.body.dataset.sent).toBe('1');
  });
  it('is attached to the right one', async () => {
    page(three);
    await run(fillPage(emptyReport(), input({ helpers: { ...input().helpers, resume: async () => cv() } }), { withAi: false }));
    expect([$('#reads').dataset.file, $('#face').dataset.file, $('#real').dataset.file]).toEqual([undefined, undefined, 'cv.pdf']);
  });
  it('is never left out: the form is not sent without it, even where the form would allow that', async () => {
    page(three);
    expect(await apply(input())).toMatchObject({ status: 'needs-you', left: [{ label: 'Resume', required: true }] });
    expect(document.body.dataset.sent).toBeUndefined();
  });
  it('is not put in a box for something else', async () => {
    page(`<form>${field('n', 'Full name')}<label for="t">Transcript</label><input type="file" id="t">${send}</form>`);
    await run(fillPage(emptyReport(), input({ helpers: { ...input().helpers, resume: async () => cv() } }), { withAi: false }));
    expect($('#t').dataset.file).toBeUndefined();
  });
  it('waits for the upload before sending', async () => {
    page(`<form>${field('n', 'Full name')}<label for="r">Resume</label><input type="file" id="r"><p id="s"></p>${send}</form>`);
    $('#r').addEventListener('change', () => { $('#s').textContent = 'Uploading…'; setTimeout(() => ($('#s').textContent = 'cv.pdf'), 4000); });
    let early = false;
    $('button').addEventListener('click', () => (early = /Uploading/.test(document.body.textContent || '')), true);
    expect(await apply(input({ helpers: { ...input().helpers, resume: async () => cv() } }))).toMatchObject({ status: 'submitted' });
    expect(early).toBe(false);
  });
});

describe('watching and stopping', () => {
  it('shows each answer before it goes in, and stops at once on Pause', async () => {
    page(`<form>${field('n', 'Full name')}${field('e', 'Email')}${field('p', 'Phone')}<button type="submit">Submit application</button></form>`);
    const seen: string[] = [];
    const i = input();
    i.helpers.show = async (q) => void seen.push(q.label);
    i.helpers.stopped = () => seen.length >= 2;
    expect(await apply(i)).toMatchObject({ status: 'paused' });
    expect(seen).toEqual(['Full name', 'Email']);
    expect($('#p').value).toBe('');
  });
  it('sends nothing when the user stops it at the last look, or after Pause', async () => {
    let sent = 0;
    for (const stop of ['look', 'pause']) {
      page(`<form onsubmit="return false">${field('n', 'Full name')}${field('e', 'Email')}${field('p', 'Phone')}<button type="submit">Submit application</button></form>`);
      $('button').addEventListener('click', () => sent++);
      const i = input();
      i.helpers.beforeSubmit = async () => stop !== 'look';
      expect(await apply(i, { pressing: async () => stop !== 'pause' })).toMatchObject({ status: 'paused' });
    }
    expect(sent).toBe(0);
  });
});
