// The best hiring contact is often in the posting itself: "send your resume to priya.sharma@acme.in".
// Only addresses on the company's own domain count, and never the ones postings give for
// accommodation requests, privacy or fraud reports.
import { registrableDomain } from '../companyDomain';

export interface PostingContacts {
  people: { name: string; email?: string; role?: string; profileUrl?: string }[];
  inbox?: string; // jobs@, founders@, or a name Hirivo can't be sure of
}

const EMAIL = /([a-z0-9._%+-]+)@([a-z0-9-]+(?:\.[a-z0-9-]+)+)/gi;
const HIRING_INBOX = /^(?:careers?|jobs?|hr|hiring|recruit\w*|talent|people|join\w*|apply|applications?|founders?|team|hello|hi|resumes?|cv|work|internships?)$/;
const NOT_HIRING = /accommodat|accessib|disabilit|privacy|gdpr|data protection|legal|grievance|complain|fraud|phishing|scam|report|unsubscribe|support|press|media|sales|security|no-?reply|donotreply/i;
const APPLY_CONTEXT = /\b(?:resume|résumé|cv|apply|application|interested|reach (?:out|me|us)|contact|e-?mail|write to|drop)\b/i;
const cap = (w: string) => w[0].toUpperCase() + w.slice(1).toLowerCase();

export function postingContacts(text: string | undefined, domain: string | undefined): PostingContacts {
  const out: PostingContacts = { people: [] };
  if (!text || !domain) return out;
  const own = registrableDomain(domain);
  for (const m of text.matchAll(EMAIL)) {
    const local = m[1].toLowerCase();
    const email = m[0].toLowerCase();
    if (registrableDomain(m[2]) !== own || out.people.some((p) => p.email === email)) continue;
    // Same sentence only, so an accommodation notice doesn't rule out the hiring contact above it.
    const before = text.slice(Math.max(0, m.index - 140), m.index).split(/\n|[.!?]\s/).pop() || '';
    if (NOT_HIRING.test(local) || NOT_HIRING.test(before)) continue;
    if (HIRING_INBOX.test(local)) {
      out.inbox ||= email;
      continue;
    }
    const parts = local.split(/[._]/);
    const around = `${text.slice(Math.max(0, m.index - 80), m.index)} ${text.slice(m.index + m[0].length, m.index + m[0].length + 80)}`;
    if (parts.length === 2 && parts.every((p) => /^[a-z]{2,}$/.test(p)) && !parts.some((p) => HIRING_INBOX.test(p))) {
      out.people.push({ name: parts.map(cap).join(' '), email });
    } else if (/^[a-z]{3,}$/.test(local) && new RegExp(`(?:^|[^\\w@.])${cap(local)}\\b`).test(around)) {
      out.people.push({ name: cap(local), email });
    } else if (APPLY_CONTEXT.test(before)) {
      out.inbox ||= email; // a real address for this job, but no name to greet: "Hi there"
    }
  }
  return out;
}
