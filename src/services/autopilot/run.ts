// Autopilot: for each job the user hands over, start to finish with no clicks:
//   1. read the posting (ATS API, or the page itself),
//   2. find the company's website and run the Real / Safety / Fit checks,
//   3. open the application and fill in every question. It is submitted when the user says yes on the
//      page (or by itself, if they chose that),
//   4. research the people there and recent news,
//   5. write and send one email per founder or hiring person with a verified address, from the job
//      description and the role the user wants (through the user's own Gmail).
// Runs in the offscreen document (it needs DOMParser). Tabs, Gmail and notifications are done by
// the background worker through `AutopilotHost`, so this file can be tested without Chrome.
// Limits that hold whatever the settings: no LinkedIn automation, verified addresses only, no
// sentence the resume doesn't back, no consent ticked and no CAPTCHA touched for the user.
import { db, type AutopilotJob, type JobSnapshot, type JobSource, type LinkedInConnection, type OpenAsk, type ResumeFact } from '../../db';
import { getSettings } from '../../db/settings';
import type { ExtractedJobData } from '../../content/extractJob';
import { atsPosting, findCompanyDomain, type PostingDetails } from './details';
import { asksOf, AUTOMATION_DEFAULTS, READY, jobIdOf, logStep, mayAct, nextQueued, requeueStale, setJob } from './queue';
import { runJobChecks } from '../jobChecks';
import { addLinkedInTasks, pickLinkedInPeople, researchPeople } from '../people';
import { patternProof } from '../people/emailPattern';
import { AUDIENCE_LABEL, hiringContacts, pickRecipients, writeDrafts } from '../multiOutreach';
import { findHooks, hookForWriter } from '../hookFinder';
import { dailyCapStatus, recordOutreach, stripCitations } from '../outreach';
import { gmailConnected } from '../gmail';
import { setJobStatus } from '../discover';
import { companyDomainOf } from '../companyDomain';
import { linkedInPosting } from '../discover/sources/linkedin';
import { companyPage } from '../linkedinCompany';
import { findOwnForm, resolveCompanyPosting } from './resolve';
import { canApplyAt, FORM_HOSTS, portalOf } from './hosts';
import { isLinkedInPost } from '../contacts/linkedinPosts';
import { FREE_EMAIL_DOMAINS } from '../scamShield';

export interface ApplyReport {
  status: 'submitted' | 'ready' | 'needs-you' | 'failed' | 'paused';
  filled: number;
  written: number;
  left: { label: string; note?: string; required: boolean; once?: boolean; kind?: string; options?: string[]; field?: OpenAsk['field'] }[];
  needs?: string;
  tabId?: number;
  error?: string;
}

export interface AutopilotHost {
  /** Reads a job page in a background tab (sites outside the ATS APIs). */
  readPage(url: string): Promise<ExtractedJobData | null>;
  /** Saves a Gmail draft (resume attached if asked) and sends it. */
  sendEmail(m: { to: string; subject: string; body: string; attachResume: boolean }): Promise<{ draftId: string; threadId: string }>;
  /**
   * Opens the application in a background tab, fills it, and submits if `submit` and nothing needs
   * the user. Without `keepTab` the tab is closed when the user has to finish (it refills on reopen).
   */
  apply(url: string, submit: boolean, keepTab?: boolean, jobId?: string): Promise<ApplyReport>;
  /** Shows the application's page while Hirivo is still writing to people, if the user watches. */
  open?(url: string, jobId: string): Promise<void>;
  /** Opens the posting on its portal for the user to press Apply; Hirivo goes on where that leads. False when they are busy elsewhere. */
  portal?(jobId: string): Promise<boolean>;
  /** Closes that page when the job ends before its form was reached. */
  close?(jobId: string): Promise<void>;
  notify(title: string, message: string, jobId: string): Promise<void>;
  /** Whether the user let Hirivo read any website (company sites, careers pages). */
  canReadAnySite(): Promise<boolean>;
  sleep(ms: number): Promise<void>;
}

// Addresses Autopilot may email: given in the posting, listed publicly, in the user's own export, or in the company's
// email format proven by real addresses at that domain. Plain guesses never.
const VERIFIED = new Set(['in-posting', 'listed', 'from-export', 'pattern-confirmed']);
const words = (s: string) => stripCitations(s).split(/\s+/).filter(Boolean).length;
export { portalOf } from './hosts';
/** Sources that point to a job kept somewhere else. */
const PASSED_ON = new Set<JobSource>(['feeds', 'web', 'remotive', 'remoteok', 'himalayas', 'jobicy', 'arbeitnow', 'remotejobs']);
/** A person doesn't send applications seconds apart: 1-3 minutes between jobs. */
export const PACE_MS = { min: 60_000, spread: 120_000 };

let running = false;

/** The user pressed Pause while a job was being worked on. */
class Paused extends Error {}
const orPause = async (id: string) => {
  if (!(await mayAct(id))) throw new Paused();
};

/** Waits out the gap between two applications. A job the user hands over meanwhile doesn't wait. */
async function gap(host: AutopilotHost) {
  const ms = PACE_MS.min + Math.random() * PACE_MS.spread;
  const next = await nextQueued();
  if (!next) return;
  await db.autopilot.update(next.id, { startsAt: Date.now() + ms });
  for (let waited = 0; waited < ms; waited += 5000) {
    await host.sleep(Math.min(5000, ms - waited));
    const now = await nextQueued();
    if (!now || (now.id !== next.id && !now.auto)) break;
  }
  await db.autopilot.update(next.id, { startsAt: undefined });
}

/** Works through the queue one job at a time. Safe to call repeatedly; only one run at a time. */
export async function runQueue(host: AutopilotHost): Promise<void> {
  if (running) return;
  running = true;
  const startedAt = Date.now();
  try {
    await requeueStale();
    for (let job = await nextQueued(); job; job = await nextQueued()) {
      const sent = job.emailed.length;
      try {
        await processJob(job, host);
      } catch (err: any) {
        if (err instanceof Paused) await logStep(job.id, 'Paused. Hirivo goes on from here when you press Start.', 'neutral', { status: 'queued', stage: undefined });
        else await logStep(job.id, `Stopped: ${err?.message || err}`, 'risk', { status: 'failed', stage: undefined });
      }
      await host.close?.(job.id).catch(() => undefined);
      const paused = (await db.autopilot.get(job.id))?.status === 'queued';
      await db.autopilot.update(job.id, { progress: undefined, ...(paused ? {} : { watchTab: undefined }) });
      // The wait is between things companies receive; a job that was skipped sent nothing.
      const after = await db.autopilot.get(job.id);
      if (after?.applied || (after?.emailed.length || 0) > sent) await gap(host);
    }
    await summarise(host, startedAt).catch(() => undefined);
  } finally {
    running = false;
  }
}

/** One notification for a whole automatic round, instead of one per company. */
async function summarise(host: AutopilotHost, since: number) {
  const round = (await db.autopilot.toArray()).filter((j) => j.auto && j.updatedAt >= since);
  const applied = round.filter((j) => j.applied).length;
  const emailed = round.reduce((n, j) => n + j.emailed.length, 0);
  const waiting = round.filter((j) => j.status === 'needs-you').length;
  if (!applied && !emailed && !waiting) return;
  const questions = new Set(round.flatMap((j) => (j.status === 'needs-you' ? (j.asks || []).map((a) => a.label.toLowerCase()) : []))).size;
  const n = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
  await host.notify(
    applied ? `Applied to ${n(applied, 'company', 'companies')}` : emailed ? `Wrote to ${n(emailed, 'person', 'people')}` : `${n(waiting, 'application')} waiting for you`,
    [applied && emailed ? `Wrote to ${n(emailed, 'person', 'people')}.` : '', waiting ? `${n(waiting, 'application needs', 'applications need')} one more thing from you${questions ? `; ${n(questions, 'question')} to answer once, in Hirivo → Home` : ', in Hirivo → Home'}.` : 'Nothing needs you.'].filter(Boolean).join(' '),
    'round'
  );
}

async function readPosting(item: AutopilotJob, host: AutopilotHost, canRead: boolean): Promise<{ details: PostingDetails; hints: string[] } | null> {
  if (isLinkedInPost(item.url)) {
    // Read from the user's own screen when they saved it; there is nothing to fetch.
    const saved = await db.jobs.get(item.id);
    if (!saved?.poster) return null;
    const domain = saved.poster.email?.split('@')[1];
    return {
      details: { title: saved.title, company: saved.company, location: saved.location, description: saved.description, applyUrl: item.url },
      hints: domain && !FREE_EMAIL_DOMAINS.includes(domain) ? [domain] : [],
    };
  }
  const fromApi = await atsPosting(item.url).catch(() => null);
  if (fromApi) return { details: { ...fromApi, company: fromApi.company || item.company }, hints: [] };
  if (portalOf(item.url) === 'LinkedIn') {
    // Logged-out only: never a LinkedIn tab with the user's session.
    const li = await linkedInPosting(item.url);
    if (!li) return null;
    // The company's own LinkedIn page gives its real website, better than a guess from its name.
    const page = await companyPage(li.companyUrl).catch(() => undefined);
    return { details: { title: li.title, company: li.company, location: li.location, description: li.description, postedAt: li.postedAt, poster: li.poster, easyApply: li.easyApply, applyUrl: li.applyUrl && canApplyAt(li.applyUrl, canRead) ? li.applyUrl : item.url }, hints: page?.website ? [page.website] : [] };
  }
  if (!canRead && !FORM_HOSTS.test(new URL(item.url).hostname) && !portalOf(item.url)) return null;
  const page = await host.readPage(item.url);
  if (!page || page.description.length < 120) return null;
  return {
    details: { title: page.title || item.title, company: page.company || item.company, location: page.location, description: page.description, applyUrl: page.atsUrl || item.url, postedAt: page.postedDate },
    hints: [page.companyDomain || ''].filter(Boolean),
  };
}

export async function processJob(item: AutopilotJob, host: AutopilotHost): Promise<void> {
  const id = item.id;
  const stage = (text: string) => setJob(id, { status: 'working', stage: text });
  const settings = await getSettings();
  const ap = { ...AUTOMATION_DEFAULTS, ...settings.autopilot };
  await setJob(id, { startsAt: undefined, progress: undefined });
  // LinkedIn's job page doesn't say "remote"; the search that found it does.
  const found = (await db.discovered.toArray()).find((d) => jobIdOf(d.url) === id);
  const foundRemote = Boolean(found?.remote);

  // Portals are never applied on. Use the company's own posting when the same job is there.
  // The same for sites and posts that only pass jobs on: applying on the company's own board is surer.
  // LinkedIn's posting is read first: it often links to the company's own form, which beats a guess.
  const portal = portalOf(item.url);
  if ((portal && portal !== 'LinkedIn') || (found && PASSED_ON.has(found.source) && !FORM_HOSTS.test(new URL(item.url).hostname))) {
    const known = (await db.jobs.get(id))?.atsUrl;
    let target = known && FORM_HOSTS.test(new URL(known).hostname) ? known : undefined;
    if (!target) {
      await stage(`Looking for this job on ${item.company}’s own board`);
      const own = await resolveCompanyPosting(item.company, item.title).catch(() => null);
      if (own) {
        target = own.url;
        await logStep(id, `Found it on ${item.company}’s own ${own.ats[0].toUpperCase()}${own.ats.slice(1)} board, so Hirivo can apply there.`, 'ok');
      }
    }
    if (target) {
      item = { ...item, url: target };
      await setJob(id, { url: target });
    }
  }

  await stage('Reading the job');
  const canRead = await host.canReadAnySite();
  // Asked for by the user just now: its page opens at once, and the checks run while they look at it.
  const show = ap.watch !== false && !item.auto;
  if (show && canApplyAt(item.url, canRead)) await host.open?.(item.url, id).catch(() => undefined);
  const posting = await readPosting(item, host, canRead);
  if (!posting) {
    await logStep(id, canRead ? 'Couldn’t read this job page.' : 'Couldn’t read this job. Allow Hirivo to read websites in Settings → Automation.', 'risk', { status: 'failed', stage: undefined });
    return;
  }
  const details: PostingDetails = foundRemote && !/remote/i.test(posting.details.location) ? { ...posting.details, location: `Remote (${posting.details.location})` } : posting.details;
  await logStep(id, `Read “${details.title}” at ${details.company}.`, 'ok', { title: details.title, company: details.company });

  // ---- company and checks ----
  await stage('Checking the company');
  const facts = await db.facts.toArray();
  const [resume, connections] = await Promise.all([db.resumes.get('primary'), db.connections.toArray()]);
  const previous = await db.jobs.get(id);
  const domain = canRead
    ? await findCompanyDomain(details.company, [previous?.companyDomain, ...posting.hints, details.applyUrl]).catch(() => undefined)
    : companyDomainOf(previous?.companyDomain) || posting.hints.map((h) => companyDomainOf(h)).find(Boolean);
  if (portalOf(details.applyUrl)) {
    await stage(`Looking for ${details.company}’s own application form`);
    const known = previous?.atsUrl && canApplyAt(previous.atsUrl, canRead) ? previous.atsUrl : undefined;
    const own = await findOwnForm({ ...details, applyUrl: known, website: domain }, canRead).catch(() => null);
    if (own) {
      details.applyUrl = own.url;
      await logStep(id, own.how, 'ok');
    }
    await stage('Checking the company');
  }
  if (show && canApplyAt(details.applyUrl, canRead)) await host.open?.(details.applyUrl, id).catch(() => undefined);
  const job: JobSnapshot = {
    ...previous,
    id,
    url: item.url,
    title: details.title,
    company: details.company,
    companyDomain: domain,
    location: details.location,
    description: details.description,
    poster: previous?.poster ?? details.poster,
    postedDate: details.postedAt?.slice(0, 10),
    atsUrl: FORM_HOSTS.test(new URL(details.applyUrl).hostname) ? details.applyUrl : previous?.atsUrl,
    analyzedAt: previous?.analyzedAt ?? 0,
  };
  const { job: checked, fitError } = await runJobChecks(job, { resume, facts, settings });
  await db.jobs.put(checked);
  await setJob(id, { companyDomain: domain, formUrl: canApplyAt(details.applyUrl, canRead) ? details.applyUrl : undefined });
  await logStep(
    id,
    [
      domain ? `Company site: ${domain}.` : 'Company website not found.',
      checked.fitScore !== undefined ? `Fit ${checked.fitScore}%.` : fitError ? `Fit check failed (${fitError}).` : '',
      checked.scamLevel === 'clear' ? 'No scam signs.' : checked.scamLevel === 'caution' ? 'Scam Shield: check the listing.' : '',
    ]
      .filter(Boolean)
      .join(' '),
    checked.scamLevel === 'risk' ? 'risk' : 'ok'
  );
  if (!item.force && checked.scamLevel === 'risk') {
    const why = checked.scamFindings?.find((f) => f.tone === 'risk')?.text || 'Scam Shield flagged this listing.';
    await logStep(id, `Skipped to protect you: ${why}`, 'risk', { status: 'skipped', stage: undefined });
    await host.notify(`Skipped ${details.company}`, why, id);
    return;
  }
  if (!item.force && item.auto && checked.scamLevel === 'caution') {
    await logStep(id, `Skipped, doubtful listing: ${checked.scamFindings?.[0]?.text || 'Scam Shield has a warning.'} Press Run anyway if you trust it.`, 'caution', { status: 'skipped', stage: undefined });
    return;
  }
  if (!item.force && (checked.ghostScore ?? 0) >= 60 && checked.atsType !== 'unknown') {
    await logStep(id, `Skipped: ${checked.ghostReasons?.[0] || 'the role looks closed on the company’s own board.'}`, 'caution', { status: 'skipped', stage: undefined });
    return;
  }

  await orPause(id);

  // ---- the application, then the people ----
  // The form comes first: the user pressed Apply and is watching it.
  const form = !isLinkedInPost(details.applyUrl) && canApplyAt(details.applyUrl, canRead);
  if (form) await fillApplication(id, item, details, ap.autoSubmit === true, host);
  const emailed = await writeToPeople({ id, item, details, checked, domain, canRead, ap, settings, facts, connections, host, afterForm: form });
  if (!form) await withoutForm(id, item, details, emailed, canRead, host);
}

type Settings = Awaited<ReturnType<typeof getSettings>>;
interface Reach {
  id: string;
  item: AutopilotJob;
  details: PostingDetails;
  checked: JobSnapshot;
  domain?: string;
  canRead: boolean;
  ap: typeof AUTOMATION_DEFAULTS;
  settings: Settings;
  facts: ResumeFact[];
  connections: LinkedInConnection[];
  host: AutopilotHost;
  afterForm: boolean; // the application is already filled in, and its row must keep saying so
}

/** Finds the founders and hiring people, and writes to them within the user's settings. Returns who was emailed. */
async function writeToPeople({ id, item, details, checked, domain, canRead, ap, settings, facts, connections, host, afterForm }: Reach): Promise<string[]> {
  const stage = (text: string) => setJob(id, afterForm ? { stage: text } : { status: 'working', stage: text });
  // ---- people, emails and LinkedIn notes ----
  const emailed: string[] = [...item.emailed];
  const wantNotes = ap.linkedinNotes !== false;
  if (ap.sendEmails || wantNotes) {
    await stage('Researching people');
    const { lookup, ladder, founders, pattern } = await researchPeople({
      company: details.company,
      jobTitle: details.title,
      domain,
      college: settings.userCollege,
      connections,
      hasMx: checked.legitDetails?.hasMx,
      canRead,
      jobText: details.description,
      poster: checked.poster,
    });
    const people = ladder.filter((c) => c.tier <= 3);
    await logStep(
      id,
      [
        people.length ? `Found ${people.length} ${people.length === 1 ? 'person' : 'people'}${founders.length ? ` (${founders.length} from ${details.company}'s YC page)` : ''}.` : 'No people found on the company’s site.',
        pattern ? `Email format: ${patternProof(pattern)}.` : '',
      ]
        .filter(Boolean)
        .join(' '),
      'neutral'
    );
    const gmail = ap.sendEmails && (await gmailConnected());
    if (ap.sendEmails && !gmail) {
      await logStep(id, 'Emails skipped: connect Gmail in Settings → Gmail so Hirivo can send them.', 'caution');
    } else if (ap.sendEmails) {
      const sentBefore = new Set((await db.outreach.toArray()).filter((o) => Date.now() - o.createdAt < 60 * 86_400_000).map((o) => o.recipientEmail.toLowerCase()));
      const recipients = pickRecipients(
        // Who counts is decided before anyone is dropped as already emailed, so a second role at
        // the company doesn't fall through to its inbox.
        hiringContacts(ladder.filter((c) => c.emailStatus && VERIFIED.has(c.emailStatus)), details.title).filter((c) => !sentBefore.has((c.email || '').toLowerCase())),
        details.title,
        Math.max(1, Math.min(5, ap.peoplePerCompany || 3))
      );
      if (!recipients.length) {
        await logStep(id, `No founder, HR or hiring manager with a verified email address ${domain ? `at ${domain}` : 'found'}. Nobody else is written to, and guessed addresses are never emailed automatically.`, 'neutral');
      } else {
        await logStep(id, `Writing to ${recipients.map((r) => `${r.name || 'the hiring inbox'} (${AUDIENCE_LABEL[r.audience]})`).join(', ')}.`, 'neutral');
        const hooks = await findHooks({ company: details.company, domain, githubOrg: lookup?.githubOrg, feedUrl: lookup?.feedUrl, siteAllowed: canRead, context: details.description.slice(0, 2500) }).catch(() => []);
        const drafts = await writeDrafts({ job: checked, recipients, facts, voiceProfile: await db.voiceProfiles.get('default'), settings, hook: hooks[0] ? hookForWriter(hooks[0]) : undefined });
        for (const [i, d] of drafts.entries()) {
          if (d.unverified > 0 || words(d.body) < 35) {
            await logStep(id, `Didn’t send to ${d.recipient.email}: the email couldn’t be written from your resume alone.`, 'caution');
            continue;
          }
          const { used, cap } = await dailyCapStatus();
          if (used >= cap) {
            await logStep(id, `Today’s email limit (${cap}) is reached; raise it in Settings → Automation. The rest were not sent.`, 'caution');
            break;
          }
          if (i > 0) await host.sleep(30_000 + Math.random() * 60_000); // a person doesn't send five emails in one second
          if (!(await mayAct(id))) {
            if (!afterForm) throw new Paused();
            break; // paused, or the user said no to this job
          }
          await stage(`Emailing ${d.recipient.name || d.recipient.email}`);
          const sent = await host.sendEmail({ to: d.recipient.email, subject: d.subject, body: stripCitations(d.body), attachResume: true });
          const record = await recordOutreach({
            jobId: id,
            companyName: details.company,
            jobTitle: details.title,
            recipientName: d.recipient.name || 'Hiring team',
            recipientEmail: d.recipient.email,
            contactType: d.recipient.contactType,
            channel: 'email',
            subject: d.subject,
            body: stripCitations(d.body),
            factsCited: d.factsCited,
            gmailDraftId: sent.draftId,
            gmailThreadId: sent.threadId,
          });
          await db.outreach.update(record.id, { autopilot: true });
          emailed.push(d.recipient.email);
          await logStep(id, `Sent to ${d.recipient.name || 'the hiring team'} <${d.recipient.email}>.`, 'ok', { emailed: [...emailed] });
        }
      }
    }
    if (wantNotes) {
      const tasks = await addLinkedInTasks(pickLinkedInPeople(ladder, details.title), { id, company: details.company, title: details.title, description: details.description }, facts, { autopilot: true });
      if (tasks.length) await logStep(id, `Prepared ${tasks.length} LinkedIn ${tasks.length === 1 ? 'note' : 'notes'} in Tracker (${tasks.map((t) => t.name).join(', ')}). Open each and press Send.`, 'neutral');
    }
  }
  if (afterForm) await setJob(id, { stage: undefined });
  return emailed;
}

async function withoutForm(id: string, item: AutopilotJob, details: PostingDetails, emailed: string[], canRead: boolean, host: AutopilotHost): Promise<void> {
  // ---- the application ----
  const applyUrl = details.applyUrl;
  if (isLinkedInPost(applyUrl)) {
    // A hiring post has no form: writing to its author is the application.
    if (emailed.length) await logStep(id, 'This is a hiring post, so the email with your resume is the application.', 'ok', { status: 'done', applied: true, stage: undefined, needs: undefined });
    else await logStep(id, 'No work email for this post. Send the LinkedIn note waiting in Tracker.', 'caution', { status: 'needs-you', needs: 'Send the LinkedIn note', stage: undefined });
    if (emailed.length) await markApplied(item.url);
    return;
  }
  const where = portalOf(applyUrl);
  const needs = details.easyApply ? 'Apply on LinkedIn with Easy Apply' : where ? `Apply on ${where}` : 'Apply on the company site';
  await logStep(id, details.easyApply ? `${details.company} takes this one through LinkedIn’s Easy Apply, which only you can send. Hirivo never acts in your LinkedIn account.` : where ? `No form of ${details.company}’s own was found for this job, and Hirivo never acts in your ${where} account. Press Apply on it; if that opens the company’s own site, Hirivo fills in the form there.` : `Apply on their site: ${applyUrl}${canRead ? '' : '. Allow Hirivo to read websites in Settings → Automation and it can fill this in too.'}`, 'caution', { status: 'needs-you', needs, stage: undefined });
  // The user is waiting for it: straight to the page where they press Apply.
  if (!item.auto && where && (await host.portal?.(id).catch(() => false))) return;
  // Automatic hand-overs are summed up after each search instead of one notification per job.
  if (!item.auto) await host.notify(`${details.company}: ${needs.toLowerCase()}`, emailed.length ? `Emailed ${emailed.length} ${emailed.length === 1 ? 'person' : 'people'}. The application isn't on a form Hirivo can fill.` : `The application isn't on a form Hirivo can fill.`, id);
}

/** Opens the form, fills it in, and leaves it for the user's yes (or submits it, if they chose that). */
async function fillApplication(id: string, item: AutopilotJob, details: PostingDetails, submit: boolean, host: AutopilotHost): Promise<void> {
  const applyUrl = details.applyUrl;
  const stage = (text: string) => setJob(id, { status: 'working', stage: text });
  await orPause(id);
  await stage('Filling in the application');
  // Automatic runs close the tab when it needs the user, so tabs don't pile up; it refills on reopen.
  const report = await host.apply(applyUrl, submit, !item.auto, id);
  if (report.status === 'paused') throw new Paused();
  const summary = `Filled ${report.filled} answers${report.written ? `, wrote ${report.written} from your resume` : ''}.`;
  if (report.status === 'submitted') {
    await logStep(id, `${summary} Submitted.`, 'ok', { status: 'done', applied: true, stage: undefined, needs: undefined });
    await markApplied(item.url, applyUrl);
    if (!item.auto) await host.notify(`Applied to ${details.company}`, `${details.title}. ${summary}`, id);
  } else if (report.status === 'failed') {
    await logStep(id, `Couldn’t fill the form: ${report.error || 'unknown error'}.`, 'risk', { status: 'failed', stage: undefined, tabId: report.tabId });
  } else {
    const needs = report.status === 'ready' ? READY : report.needs || 'Finish the form';
    const required = report.left.filter((l) => l.required);
    await logStep(id, `${summary} ${report.status === 'ready' ? 'It waits for your yes before it is submitted' : needs}${required.length ? `: ${required.map((l) => l.label).slice(0, 3).join('; ')}` : ''}.`, 'caution', {
      status: 'needs-you',
      needs,
      stage: undefined,
      tabId: report.tabId,
      ready: report.status === 'ready' || undefined,
      asks: asksOf(required),
      asksOnly: required.length > 0 && required.every((l) => l.once),
    });
    const ready = report.status === 'ready';
    if (!item.auto) await host.notify(ready ? `Submit to ${details.company}?` : `${details.company}: one step left`, ready ? `${details.title} is filled in. Read it and press Submit application, or say no.` : `${needs}. The form is open in a tab and everything else is filled.`, id);
  }
}

async function markApplied(...urls: string[]) {
  const keys = new Set(urls.map(jobIdOf));
  for (const d of await db.discovered.toArray()) if (keys.has(jobIdOf(d.url)) && d.status !== 'applied') await setJobStatus(d.id, 'applied');
}
