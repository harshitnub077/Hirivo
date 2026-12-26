// Job, company and email of people the user already knows, from a LinkedIn page they have open: their
// Connections list, a search of their connections, or one person's profile. LinkedIn's own download
// stopped saying where people work on 2026-12-20. Read once, on the user's click, from what is on
// screen; Hirivo never scrolls, opens or clicks anything there.
import { cityOf } from '../discover/geo';
import { cleanName, leafLines, linkedInProfileUrl, looksLikeName } from './linkedinPeople';

export interface PagePerson {
  name: string;
  profileUrl: string;
  headline?: string;
  email?: string;
  connectedOn?: string;
}

const CONNECTED = /^connected (?:on )?(.*\d.*)$/i;

/** What the open LinkedIn page can tell about the user's connections, from its address. */
export function connectionsPageKind(url: string): 'list' | 'profile' | null {
  if (!/^https:\/\/(?:[a-z]+\.)?linkedin\.com\//.test(url)) return null;
  if (/\/in\/[^/]+/.test(new URL(url).pathname)) return 'profile';
  return /\/mynetwork\/|\/search\/results\/(?:people|all)/.test(url) ? 'list' : null;
}

export function parseOwnConnections(doc: Document, url: string): PagePerson[] {
  if (connectionsPageKind(url) === 'profile') {
    const profileUrl = linkedInProfileUrl(url);
    const main = doc.querySelector('main') ?? doc.body;
    const h1 = main.querySelector('h1');
    const name = cleanName(h1?.textContent || doc.title.replace(/^\(\d+\)\s*/, '').split('|')[0]);
    if (!profileUrl || !name) return [];
    const lines = leafLines(h1?.closest('section') ?? main);
    const headline = (main.querySelector('.text-body-medium.break-words')?.textContent || lines.slice(lines.findIndex((l) => cleanName(l) === name) + 1).find((l) => cleanName(l) !== name) || '').replace(/\s+/g, ' ').trim();
    // Shown in "Contact info" when the user has it open.
    const email = doc.querySelector('a[href^="mailto:"]')?.getAttribute('href')?.slice(7).split('?')[0].trim().toLowerCase();
    return [{ name, profileUrl, headline: headline || undefined, email: email || undefined }];
  }
  // The Connections page and a search filtered to 1st lists only people the user knows; elsewhere
  // each card has to say "1st", so nobody is taken for a connection who isn't one.
  const allMine = /\/mynetwork\/.*connections/.test(url) || /[?&]network=[^&]*(?:%22|")F(?:%22|")/i.test(url);
  const people = new Map<string, PagePerson>();
  for (const a of Array.from(doc.querySelectorAll('a[href*="/in/"]'))) {
    const profileUrl = linkedInProfileUrl(a.getAttribute('href') || '');
    if (!profileUrl || people.has(profileUrl)) continue;
    const card = a.closest('li, [role="listitem"], [data-view-name*="connections"]') || a.parentElement?.parentElement?.parentElement;
    if (!card || (!allMine && !/\b1st\b/.test(card.textContent || ''))) continue;
    const lines = leafLines(card);
    const at = lines.findIndex(looksLikeName);
    if (at < 0) continue;
    const name = cleanName(lines[at]);
    const rest = lines.slice(at + 1).filter((l) => cleanName(l) !== name);
    const headline = rest.find((l) => !CONNECTED.test(l) && !/^(?:past|current|summary|skills):/i.test(l) && !(cityOf(l) && l.split(/\s+/).length <= 5));
    people.set(profileUrl, { name, profileUrl, headline, connectedOn: rest.map((l) => l.match(CONNECTED)?.[1]).find(Boolean) });
  }
  return [...people.values()];
}

/** "Founder & CEO at Acme | Speaker" → role and company. Company is empty when the headline names none. */
export function splitHeadline(headline: string): { position: string; company: string } {
  const parts = headline.split(/\s*[|•·]\s*/).map((s) => s.trim()).filter((s) => s && !/^(?:ex|former|previously|past)\b/i.test(s));
  for (const s of parts) {
    const m = s.match(/^(.{2,80}?)\s*(?:\bat\b|@)\s*(.{2,})$/i) || s.match(/^((?:co-?\s?)?founder[^,]*|(?:ceo|cto|coo)[^,]*?)\s*(?:,|\bof\b)\s+(.{2,})$/i);
    if (m) return { position: m[1].replace(/[,\s–-]+$/, ''), company: m[2].split(/\s*(?:[,;(]|\s[-–]\s)/)[0].trim() };
  }
  return { position: parts[0] || '', company: '' };
}

/** A search of the user's own connections, for them to open. */
export const myConnectionsSearchUrl = (keywords: string) => `https://www.linkedin.com/search/results/people/?${new URLSearchParams({ network: '["F"]', keywords, origin: 'FACETED_SEARCH' })}`;
export const MY_CONNECTIONS_PAGE = 'https://www.linkedin.com/mynetwork/invite-connect/connections/';
