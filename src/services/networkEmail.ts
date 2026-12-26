// Email to someone the user knows, from the user's own Gmail, one person at a time and only on their
// click. Addresses are ones the person shared, the company publishes, or that fit a format proven by
// real addresses there. A guess is never offered.
import { db, type LinkedInConnection } from '../db';
import { findCompanyDomain } from './autopilot/details';
import { allowAnySite, canReadAnySite } from './autopilot/client';
import { registrableDomain } from './companyDomain';
import { companyMatches } from './contactLadder';
import { createDraft, draftOpenUrl, gmailConnected, sendDraft } from './gmail';
import { resumeAttachment } from './multiOutreach';
import type { NetworkPerson } from './network';
import { dailyCapStatus, gmailComposeUrl, openUrl } from './outreach';
import { researchPeople } from './people';
import { applyPattern, nameParts } from './people/emailPattern';

export const isEmail = (s: string) => /^[^\s@<>,;]+@[^\s@<>,;]+\.[a-z]{2,}$/i.test(s.trim());

export const EMAIL_SOURCE: Record<NonNullable<LinkedInConnection['emailFrom']>, string> = {
  file: 'They share this address with their connections.',
  profile: 'From their LinkedIn contact info.',
  site: 'Listed on their company’s website.',
  format: 'In their company’s email format, confirmed by real addresses there.',
  typed: 'You added this address.',
};

export async function setEmail(person: LinkedInConnection, email: string, emailFrom: LinkedInConnection['emailFrom']): Promise<void> {
  await db.connections.update(person.id, { email: email.trim().toLowerCase(), emailFrom });
}

async function receivesMail(domain: string): Promise<boolean> {
  const res = await fetch(`https://dns.google/resolve?name=${encodeURIComponent(domain)}&type=MX`, { headers: { Accept: 'application/dns-json' } }).catch(() => undefined);
  const data = res?.ok ? await res.json().catch(() => undefined) : undefined;
  return data?.Status === 0 && Array.isArray(data.Answer) && data.Answer.length > 0;
}

const sameName = (a: string, b: string) => {
  const [x, y] = [nameParts(a), nameParts(b)];
  return !!x && !!y && x.first === y.first && x.last === y.last && !!x.last;
};

/** Looks for their work address on the company's own site. Call it first thing in a click: Chrome asks
 * once for permission to read websites. Saves what it finds; throws the reason when there is nothing. */
export async function findWorkEmail(p: NetworkPerson, wanted: string): Promise<string> {
  const { person } = p;
  if (!person.company) throw new Error('Hirivo doesn’t know where they work. Open their LinkedIn profile and press Read this page first.');
  if (!(await canReadAnySite()) && !(await allowAnySite())) throw new Error('Hirivo needs your OK to read company websites. Press the button again and choose Allow.');
  const page = (await db.companyPages.toArray()).find((c) => c.website && companyMatches(c.name, person.company));
  const domain = await findCompanyDomain(person.company, [page?.website]);
  if (!domain) throw new Error(`Couldn’t find ${person.company}’s website for certain. If you know their address, type it in.`);
  const host = registrableDomain(domain);
  if (!(await receivesMail(host))) throw new Error(`${host} doesn’t take email. If you know their address, type it in.`);
  const connections = await db.connections.toArray();
  const { lookup, pattern } = await researchPeople({ company: person.company, jobTitle: p.opening?.title || wanted, domain: host, connections, hasMx: true, canRead: true });
  const listed = lookup?.people.find((x) => x.email && sameName(x.name, person.fullName))?.email;
  const email = listed || (pattern && applyPattern(pattern, person.fullName));
  if (!email) throw new Error(`${host} doesn’t show their address or how the company writes addresses, and Hirivo won’t guess. Their LinkedIn contact info may have it.`);
  await setEmail(person, email, listed ? 'site' : 'format');
  return email;
}

export interface OutgoingEmail {
  to: string;
  subject: string;
  body: string;
  attach: boolean;
}

async function check(m: OutgoingEmail) {
  if (!isEmail(m.to)) throw new Error('That email address doesn’t look right.');
  if (!m.subject.trim() || !m.body.trim()) throw new Error('Add a subject and a message first.');
  const to = m.to.trim().toLowerCase();
  const before = (await db.outreach.toArray()).find((r) => r.channel === 'email' && r.recipientEmail.toLowerCase() === to);
  if (before) throw new Error(`You already emailed ${to} on ${new Date(before.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })}. Follow up from Tracker instead.`);
  const { used, cap } = await dailyCapStatus();
  if (used >= cap) throw new Error(`You’ve reached today’s limit of ${cap} emails, which protects your Gmail account. Carry on tomorrow, or message them on LinkedIn.`);
}

const draft = async (m: OutgoingEmail) => createDraft({ to: m.to.trim(), subject: m.subject.trim(), body: m.body, attachment: m.attach ? await resumeAttachment() : undefined });

/** Sends it now from the connected Gmail account. */
export async function sendNow(m: OutgoingEmail): Promise<{ draftId: string; threadId: string }> {
  await check(m);
  const d = await draft(m);
  const sent = await sendDraft(d.draftId).catch((err) => {
    throw new Error(`Gmail didn’t send it: ${err.message}. It is saved in your Gmail drafts.`);
  });
  return { draftId: d.draftId, threadId: sent.threadId || d.threadId };
}

/** Opens it in Gmail for the user to send: a saved draft when connected, else a filled-in window,
 * which can't carry the resume. */
export async function openInGmail(m: OutgoingEmail): Promise<{ draftId?: string; threadId?: string }> {
  await check(m);
  const gmail = await gmailConnected();
  if (!gmail) {
    await openUrl(gmailComposeUrl(m.to.trim(), m.subject.trim(), m.body));
    return {};
  }
  const d = await draft(m);
  await openUrl(draftOpenUrl(gmail.email, d.messageId));
  return { draftId: d.draftId, threadId: d.threadId };
}
