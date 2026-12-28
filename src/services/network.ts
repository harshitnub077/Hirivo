// The user's own LinkedIn connections: who among them hires, or works somewhere with an opening the
// user wants. The list comes from the file LinkedIn lets them download; where people work comes from
// that file when it says so, or from a LinkedIn page they have open. The messages are in
// networkMessages.ts, email in networkEmail.ts. Nothing here clicks or sends on LinkedIn.
import { strFromU8, unzipSync } from 'fflate';
import { db, type DiscoveredJob, type LinkedInConnection, type UserSettings } from '../db';
import { atsPosting } from './autopilot/details';
import { companyKey } from './companyName';
import { linkedInPosting } from './discover/sources/linkedin';
import { roleRelevance } from './contactLadder';
import { splitHeadline, type PagePerson } from './contacts/ownConnections';
import { parseCsv } from './csv';
import { audienceOf, isHiringPerson } from './multiOutreach';
import { recordOutreach } from './outreach';
import { parseLinkedInConnectionsCSV } from './warmPathMatcher';

export const DOWNLOAD_PAGE = 'https://www.linkedin.com/mypreferences/d/download-my-data';

/** Connections.csv, or the zip LinkedIn sends it in. With their messages in the zip, also when each
 * person last wrote: only the date is kept, never the words. */
export function readConnectionsFile(name: string, bytes: Uint8Array): LinkedInConnection[] {
  let csv: string;
  let messages: string | undefined;
  if (/\.zip$/i.test(name) || (bytes[0] === 0x50 && bytes[1] === 0x4b)) {
    const files = Object.entries(unzipSync(bytes, { filter: (f) => /(^|\/)(?:connections|messages)\.csv$/i.test(f.name) }));
    const file = files.find(([n]) => /connections\.csv$/i.test(n))?.[1];
    if (!file) throw new Error('This zip has no Connections.csv in it. On LinkedIn, tick “Connections” when you ask for your data.');
    csv = strFromU8(file);
    const inbox = files.find(([n]) => /messages\.csv$/i.test(n))?.[1];
    messages = inbox && strFromU8(inbox);
  } else csv = new TextDecoder().decode(bytes);
  const people = parseLinkedInConnectionsCSV(csv);
  if (!people.length) throw new Error('That file has no connections in it.');
  const talked = messages ? lastTalked(messages) : new Map<string, number>();
  return talked.size ? people.map((c) => (c.url && talked.has(profileKey(c)) ? { ...c, lastTalked: talked.get(profileKey(c)) } : c)) : people;
}

/** When each person who has written to the user last did, by profile address. */
function lastTalked(csv: string): Map<string, number> {
  const [headers, ...rows] = parseCsv(csv.replace(/^\ufeff/, ''));
  const col = (name: RegExp) => (headers || []).findIndex((h) => name.test(h));
  const [from, date] = [col(/^sender profile url$/i), col(/^date$/i)];
  const out = new Map<string, number>();
  if (from < 0 || date < 0) return out;
  for (const r of rows) {
    const at = Date.parse((r[date] || '').replace(/ UTC$/, 'Z').replace(' ', 'T'));
    const who = /linkedin\.com\/in\//.test(r[from] || '') ? addressKey(r[from]) : '';
    if (who && at > (out.get(who) || 0)) out.set(who, at);
  }
  return out;
}

/** What is known about a person survives a newer file that says less, as LinkedIn's now does. */
function keepKnown(c: LinkedInConnection, old?: LinkedInConnection): LinkedInConnection {
  if (!old) return c;
  // A page the user read is newer than any file that still names companies.
  const fromOld = old.readAt || !(c.company || c.position);
  const moved = !fromOld && !!old.company && companyKey(old.company) !== companyKey(c.company);
  return {
    ...c,
    ...(fromOld ? { company: old.company, companyNormalized: old.companyNormalized, position: old.position, headline: old.headline, readAt: old.readAt } : {}),
    ...(!c.email && old.email && !moved ? { email: old.email, emailFrom: old.emailFrom } : {}),
    lastTalked: c.lastTalked ?? old.lastTalked,
    school: c.school ?? old.school,
  };
}

/** Replaces the list, so a newer file never leaves duplicates; details it leaves out are kept. */
export async function saveConnections(people: LinkedInConnection[]): Promise<number> {
  await db.transaction('rw', db.connections, async () => {
    const old = new Map((await db.connections.toArray()).map((c) => [profileKey(c), c]));
    const next = people.map((c) => keepKnown(c, old.get(profileKey(c))));
    const listed = new Set(next.map(profileKey));
    await db.connections.clear();
    await db.connections.bulkPut([...next, ...[...old.values()].filter((c) => c.readAt && !listed.has(profileKey(c)))]);
  });
  return people.length;
}

/** Saves what a LinkedIn page the user read says about people they know. */
export async function addFromPage(found: PagePerson[], now = Date.now()): Promise<{ read: number; withJob: number }> {
  let withJob = 0;
  await db.transaction('rw', db.connections, async () => {
    const all = new Map((await db.connections.toArray()).map((c) => [profileKey(c), c]));
    for (const p of found) {
      const old = all.get(addressKey(p.profileUrl));
      const { position, company } = splitHeadline(p.headline || '');
      const names = p.name.split(' ');
      const base: LinkedInConnection = old ?? { id: `page_${addressKey(p.profileUrl)}`, firstName: names[0], lastName: names.slice(1).join(' '), fullName: p.name, company: '', companyNormalized: '', position: '', email: '', connectedOn: '', url: p.profileUrl };
      // A headline that names no company says nothing against the one already known.
      const job = company ? { company, companyNormalized: company.toLowerCase(), position } : position && !base.company ? { position } : {};
      const left = !!company && !!base.company && companyKey(company) !== companyKey(base.company);
      if (company || position) withJob++;
      await db.connections.put({
        ...base,
        ...(left ? { email: '', emailFrom: undefined } : {}),
        ...job,
        ...(p.headline ? { headline: p.headline, readAt: now } : {}),
        ...(p.connectedOn && !base.connectedOn ? { connectedOn: p.connectedOn } : {}),
        ...(p.email ? { email: p.email, emailFrom: 'profile' as const } : {}),
      });
    }
  });
  return { read: found.length, withJob };
}

export type NetworkGroup = 'founder' | 'recruiter' | 'manager' | 'insider';

export interface NetworkPerson {
  key: string; // profile address, or the row when the file gives none
  person: LinkedInConnection;
  role: string; // the job of theirs that matters here
  group: NetworkGroup;
  opening?: DiscoveredJob; // a job at their company that is in the user's matches
  openings?: DiscoveredJob[]; // all of them, the best first
  score: number;
}

/** One spelling per profile: no query, slash or percent-encoding. */
export function addressKey(url: string): string {
  const bare = url.toLowerCase().replace(/[?#].*$/, '').replace(/\/+$/, '').replace(/^http:/, 'https:');
  try {
    return decodeURIComponent(bare);
  } catch {
    return bare;
  }
}
export const profileKey = (c: LinkedInConnection) => (c.url ? addressKey(c.url) : c.id);
export const jobIdForPerson = (key: string) => `network:${key}`;

// Not an employer: messaging these about an internship makes no sense.
const NO_COMPANY = /^(?:self[- ]?employed|freelance(?:r|lancing)?|stealth(?: (?:mode|startup))*|confidential|student|looking for .*|open to work|n\/?a|-+)$/i;
const NOT_HIRING = /\b(?:aspiring|student|intern|trainee|volunteer|retired|looking for|seeking)\b/i;

/** The jobs someone holds now, from a title like "Founder & CEO | ex-Google | Speaker". */
export function currentRoles(position: string): string[] {
  return position
    .split(/\s*[|•·;]\s*|\s+\/\s+/)
    .map((r) => r.replace(/[,(]?\s*\b(?:ex|former|formerly|previously)\b[-:\s].*$/i, '').replace(/[\s,(–-]+$/, '').trim())
    .filter(Boolean);
}

/** Founders and hiring people the user knows, plus anyone at a company with an opening they want. */
export function rankNetwork(people: LinkedInConnection[], openings: DiscoveredJob[], wantedTitle: string, done: Set<string>): NetworkPerson[] {
  const byCompany = new Map<string, DiscoveredJob[]>();
  // One they already applied to comes first: a word from someone inside helps most right then.
  // Then what they are looking for: an internship before a job at the same company.
  const intern = /\bintern/i.test(wantedTitle);
  const fits = (j: DiscoveredJob) => Number(intern && Boolean(j.internship || /\bintern/i.test(j.title)));
  for (const j of [...openings].sort((a, b) => Number(b.status === 'applied') - Number(a.status === 'applied') || fits(b) - fits(a) || b.score - a.score)) {
    const k = companyKey(j.company);
    if (k.length > 1 && j.scamLevel !== 'risk') byCompany.set(k, [...(byCompany.get(k) || []), j].slice(0, 8));
  }
  const out = new Map<string, NetworkPerson>();
  for (const person of people) {
    const key = profileKey(person);
    const roles = currentRoles(person.position);
    if (!person.fullName || !roles.length || NO_COMPANY.test(person.company.trim()) || done.has(key)) continue;
    const theirs = person.company ? byCompany.get(companyKey(person.company)) : undefined;
    const opening = theirs?.[0];
    const title = opening?.title || wantedTitle;
    const kind = (role: string): NetworkGroup | null => {
      const audience = NOT_HIRING.test(role) ? 'team' : audienceOf({ role, tier: 3 });
      return audience === 'founder' || audience === 'recruiter' ? audience : !NOT_HIRING.test(role) && isHiringPerson({ role, tier: 3 }, title) ? 'manager' : null;
    };
    // The role that makes them worth writing to, which isn't always the first one they list.
    const role = roles.find(kind) ?? roles[0];
    const group = kind(role) ?? (opening ? 'insider' : null);
    if (!group) continue;
    const score = (opening ? 100 + opening.score / 10 : 0) + { founder: 40, manager: 35, recruiter: 30, insider: 0 }[group] + roleRelevance(role, title).score / 10 + (person.lastTalked ? 6 : 0) + (person.email ? 3 : 0);
    out.set(key, { key, person, role, group, opening, openings: theirs, score });
  }
  return [...out.values()].sort((a, b) => b.score - a.score || a.person.fullName.localeCompare(b.person.fullName));
}

/** How many connections the file gives no job for, which is all of them since 2026-12-20. */
export const withoutJob = (people: LinkedInConnection[]) => people.filter((c) => !c.position && !c.company).length;

/** People already messaged or skipped, so nobody is asked twice. */
export async function handledPeople(): Promise<Set<string>> {
  const tasks = await db.linkedinTasks.where('status').anyOf('sent', 'skipped').toArray();
  return new Set(tasks.map((t) => addressKey(t.profileUrl)));
}

export async function sentToday(now = Date.now()): Promise<number> {
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  return (await db.linkedinTasks.where('status').equals('sent').toArray()).filter((t) => (t.doneAt || 0) >= midnight && t.jobId.startsWith('network:') && t.id.endsWith('|dm')).length;
}

export const article = (s: string) => (/^(?:[aeio]|ml\b|llm\b|nlp\b|seo\b|hr\b|sde\b|mts\b)/i.test(s) ? 'an' : 'a');
const INTERN = /\bintern(?:ship)?s?\b/i;

/** What the user wants, in a few words: "remote AI internship". */
export function wantedPhrase(settings: Pick<UserSettings, 'chosenRoles' | 'targetRoles' | 'search'>): string {
  const role = (settings.chosenRoles?.[0] || settings.targetRoles?.[0] || '').trim();
  const search = settings.search;
  const intern = INTERN.test(role) || search?.jobType === 'internship';
  const name = role.replace(INTERN, '').replace(/\s+/g, ' ').trim();
  const remote = search?.workModes?.length === 1 && search.workModes[0] === 'remote';
  return [remote ? 'remote' : '', name, intern ? 'internship' : 'role'].filter(Boolean).join(' ');
}

/** The user sent it: remember it, and track the reply like any other message. */
export async function markMessaged(p: NetworkPerson, message: string, settings: UserSettings, email?: { to: string; subject: string; draftId?: string; threadId?: string }): Promise<void> {
  const jobTitle = p.opening?.title || wantedPhrase(settings);
  await recordOutreach({
    jobId: jobIdForPerson(p.key), companyName: p.person.company, jobTitle, recipientName: p.person.fullName, recipientEmail: email?.to || '', contactType: 'WARM_CONNECTION',
    channel: email ? 'email' : 'linkedin', subject: email?.subject || `LinkedIn message: ${jobTitle}`, body: message, factsCited: [], gmailDraftId: email?.draftId, gmailThreadId: email?.threadId,
  });
  await saveHandled(p, message, jobTitle, 'sent', email ? 'email' : 'dm');
}
export const skipPerson = (p: NetworkPerson, settings: UserSettings) => saveHandled(p, '', p.opening?.title || wantedPhrase(settings), 'skipped');

async function saveHandled(p: NetworkPerson, note: string, jobTitle: string, status: 'sent' | 'skipped', by: 'dm' | 'email' = 'dm') {
  const jobId = jobIdForPerson(p.key);
  await db.linkedinTasks.put({ id: `${jobId}|${by}`, jobId, company: p.person.company, jobTitle, name: p.person.fullName, role: p.role, profileUrl: p.key, note, audience: 'connection', status, createdAt: Date.now(), doneAt: Date.now() });
}

const postings = new Map<string, string>();
/** The whole job description, for a message about it: what is saved, or read once from the public posting (LinkedIn signed out). */
export async function fullDescription(job: DiscoveredJob): Promise<string | undefined> {
  if (job.posting?.description) return job.posting.description;
  if (postings.has(job.id)) return postings.get(job.id);
  const read = await (job.source === 'linkedin' ? linkedInPosting(job.url) : atsPosting(job.url)).catch(() => null);
  if (read?.description) postings.set(job.id, read.description);
  return read?.description;
}
