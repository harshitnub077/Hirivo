// Writing to the people who decide who gets hired: a founder, the hiring manager, a recruiter, or
// whoever the posting names. Nobody else at the company is written to; the hiring inbox is used
// only when none of them can be reached. Each person gets their own email, written for what they
// do from the job description, the role the user wants and the user's resume facts.
import { jobFamily, roleRelevance, type LadderContact } from './contactLadder';
import { db, type JobSnapshot, type ResumeFact, type UserSettings, type VoiceProfile } from '../db';
import type { MailAttachment } from './gmail';
import { checkGrounding, generateProofLinkedDraft, removeUnsupported } from './proofWriter';
import { FREE_EMAIL_DOMAINS } from './scamShield';
import { wantedFor } from './wanted';

export const MAX_RECIPIENTS = 5;

export type Audience = 'connection' | 'posting' | 'hiring-manager' | 'recruiter' | 'founder' | 'leader' | 'team' | 'inbox';

export const AUDIENCE_LABEL: Record<Audience, string> = {
  connection: 'Someone you know',
  posting: 'Named in the posting',
  'hiring-manager': 'Likely hiring manager',
  recruiter: 'Recruiter / HR',
  founder: 'Founder',
  leader: 'Leadership',
  team: 'On the team',
  inbox: 'Hiring inbox',
};

/** What to say to each kind of person; goes into the writer's prompt. */
const ANGLE: Record<Audience, string> = {
  connection: 'They know the sender. Warm and short: say you are applying for this role and ask them directly for a short chat about it, since their job involves hiring.',
  posting: 'They posted this opening, or the posting names them as its contact. Name the exact role, give the two results closest to what the posting asks for, and ask about the next step.',
  'hiring-manager': 'They likely run the team that is hiring. Lead with the two results closest to the work, then ask for a 15-minute chat about the role.',
  recruiter: 'They screen candidates for this role. Name the exact role, say you are applying, give the two most relevant results, and ask about the next step or who to send the resume to.',
  founder: 'They run the company, are hiring for this role and get many emails. Three or four sentences: the role and the problem in the posting it exists to solve, the single result closest to that problem, and one easy ask (15 minutes this week).',
  leader: 'A senior leader, not necessarily hiring. Brief: the role, one strong result, and ask who the right person to talk to is.',
  team: 'They work on the team. Ask for a short chat about what the work is like and whether they would pass the application along; no hard sell.',
  inbox: "A shared hiring inbox. Name the exact role in the subject and first line, say you are applying, give the two most relevant results, and mention the resume.",
};

export interface Recipient {
  id: string;
  name: string;
  role?: string;
  email: string;
  emailStatus?: 'in-posting' | 'listed' | 'from-export' | 'pattern-confirmed' | 'guessed' | 'typed';
  audience: Audience;
  contactType: 'WARM_CONNECTION' | 'ALUMNI' | 'COLD_HIRING_MGR';
}

// "Founder's Office Associate" and "EA to the CEO" work near a founder; they aren't one.
const NEAR_A_FOUNDER = /founders?['’]?s?['’]? office|\b(?:assistant|ea|chief of staff)\b/;
const FOUNDER = /founder|\bceo\b|managing director|proprietor|^(?:co-?)?owner\b/;

export function audienceOf(c: Pick<LadderContact, 'tier' | 'role' | 'inPosting'>): Audience {
  if (c.tier === 1) return 'connection';
  if (c.tier === 5) return 'inbox';
  const r = (c.role || '').toLowerCase();
  if (/recruit|talent|people (?:ops|partner|team)|\bhr\b|human resources|hiring/.test(r)) return 'recruiter';
  if (FOUNDER.test(r) && !NEAR_A_FOUNDER.test(r)) return 'founder';
  if (c.inPosting) return 'posting';
  if (/\b(head of|vp|vice president|director|manager|lead|cto|cpo|chief)\b/.test(r)) return /\b(cto|cpo|chief|vp|vice president|director)\b/.test(r) ? 'leader' : 'hiring-manager';
  return 'team';
}

/** Whether this person decides, or screens, who gets hired for this job. */
export function isHiringPerson(c: Pick<LadderContact, 'tier' | 'role' | 'inPosting'>, jobTitle: string): boolean {
  if (c.inPosting) return true;
  if (c.tier === 4 || c.tier === 5) return false;
  const audience = audienceOf({ role: c.role, tier: 3 }); // by role, even for people the user knows
  if (audience === 'founder' || audience === 'recruiter') return true;
  if (NEAR_A_FOUNDER.test((c.role || '').toLowerCase())) return false;
  // A manager counts only in the job's own field: an office manager won't hire an engineer.
  if (roleRelevance(c.role || '', jobTitle).label === 'Likely hiring manager') return true;
  return jobFamily(jobTitle) === 'data' && /\bcto\b|chief technology/i.test(c.role || '');
}

/** The founders and hiring people on the ladder; the hiring inbox only when none has an address. */
export function hiringContacts(ladder: LadderContact[], jobTitle: string): LadderContact[] {
  const people = ladder.filter((c) => isHiringPerson(c, jobTitle));
  return people.some((c) => c.email) ? people : [...people, ...ladder.filter((c) => c.tier === 5)];
}

export const ORDER: Audience[] = ['posting', 'connection', 'founder', 'hiring-manager', 'recruiter', 'inbox', 'leader', 'team'];

export function toRecipient(c: LadderContact): Recipient | null {
  if (!c.email) return null;
  const audience = audienceOf(c);
  // The ladder ranks "Likely hiring manager" from the job family; trust it over the title regex.
  const hm = c.tier === 3 && audience !== 'founder' && audience !== 'posting' && /likely hiring manager/i.test(c.why) ? 'hiring-manager' : audience;
  return { id: c.id, name: c.tier === 5 ? '' : c.name, role: c.tier === 5 ? undefined : c.role, email: c.email, emailStatus: c.emailStatus, audience: hm, contactType: c.contactType };
}

/** Up to five founders and hiring people with an email: one of each kind first, then the rest. */
export function pickRecipients(ladder: LadderContact[], jobTitle: string, max = MAX_RECIPIENTS): Recipient[] {
  const all = hiringContacts(ladder, jobTitle).map(toRecipient).filter((r): r is Recipient => r !== null);
  const seen = new Set<string>();
  const picked: Recipient[] = [];
  const take = (r: Recipient) => {
    const key = r.email.toLowerCase();
    if (seen.has(key) || picked.length >= max) return;
    seen.add(key);
    picked.push(r);
  };
  for (const a of ORDER) {
    const first = all.find((r) => r.audience === a && !seen.has(r.email.toLowerCase()));
    if (first) take(first);
  }
  for (const r of all) take(r);
  // The order the user sees is the order of priority.
  return picked.sort((a, b) => ORDER.indexOf(a.audience) - ORDER.indexOf(b.audience));
}

/** A typed-in person: business addresses only, and a plausible email. */
export function manualRecipient(name: string, role: string, email: string): Recipient {
  const clean = email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) throw new Error('That email address doesn’t look right.');
  if (FREE_EMAIL_DOMAINS.includes(clean.split('@')[1])) throw new Error('Use their work email. Hirivo only writes to business addresses.');
  const r = { tier: 3 as const, role };
  return { id: `typed:${clean}`, name: name.trim(), role: role.trim() || undefined, email: clean, emailStatus: 'typed', audience: audienceOf(r), contactType: 'COLD_HIRING_MGR' };
}

export interface PersonDraft {
  recipient: Recipient;
  subject: string;
  body: string;
  unverified: number;
  factsCited: string[];
  /** Sentences Hirivo cut because the resume doesn't back them (shown to the user). */
  removed: string[];
}

/** Writes one email per person, one at a time (free AI tiers rate-limit bursts). */
export async function writeDrafts(
  input: { job: JobSnapshot; recipients: Recipient[]; facts: ResumeFact[]; voiceProfile?: VoiceProfile; settings: UserSettings; hook?: string },
  onProgress?: (done: number, total: number) => void
): Promise<PersonDraft[]> {
  const out: PersonDraft[] = [];
  const wanted = wantedFor(input.settings, input.job);
  const requirements = [...(input.job.fitEvidence || [])].sort((a, b) => Number(b.met) - Number(a.met)).map((r) => r.text);
  for (const [i, r] of input.recipients.entries()) {
    onProgress?.(i, input.recipients.length);
    const d = await generateProofLinkedDraft({
      jobTitle: input.job.title,
      companyName: input.job.company,
      recipientName: r.name || undefined,
      recipientRole: r.role || (r.audience === 'inbox' ? 'the hiring team inbox' : undefined),
      angle: ANGLE[r.audience],
      facts: input.facts,
      voiceProfile: input.voiceProfile,
      realSignalHook: input.hook,
      requirements,
      senderName: input.settings.userFullName,
      jobText: input.job.description,
      wanted,
    });
    // Several emails at once means less line-by-line attention, so unsupported sentences are cut
    // here (after the writer's own repair round) instead of waiting for the user to remove them.
    let body = d.emailBody;
    const removed = d.groundedSentences.filter((g) => !g.isGrounded).map((g) => g.sentence);
    const opts = { company: input.job.company, hasHook: Boolean(input.hook), hookText: input.hook, jobText: input.job.description, wanted };
    if (removed.length) body = removeUnsupported(body, input.facts, opts);
    const g = checkGrounding(body, input.facts, opts);
    out.push({ recipient: r, subject: d.emailSubject, body, unverified: g.unverifiedClaimsCount, factsCited: g.citedFactIds, removed });
  }
  onProgress?.(input.recipients.length, input.recipients.length);
  return out;
}

/** The uploaded resume as a mail attachment, or undefined when only text was pasted. */
export async function resumeAttachment(): Promise<MailAttachment | undefined> {
  const file = await db.resumeFiles.get('primary');
  if (!file) return undefined;
  const bytes = new Uint8Array(await file.data.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return { name: file.name, type: file.type || 'application/pdf', base64: btoa(binary) };
}
