import { db, LinkedInConnection } from '../db';
import { parseCsv } from './csv';

export interface WarmPathMatch {
  connection: LinkedInConnection;
  matchType: 'DIRECT_COMPANY' | 'ALUMNI_AT_COMPANY';
  matchScore: number;
}

/**
 * LinkedIn's connections file. Until 2026-12-20 it had each person's email (when they allowed it),
 * company and position; since then only the name, profile link and date. Both are read.
 */
export function parseLinkedInConnectionsCSV(csvText: string): LinkedInConnection[] {
  const rows = parseCsv(csvText.replace(/^\ufeff/, ''));
  // A note about missing emails comes before the headers.
  const at = rows.slice(0, 12).findIndex((r) => r.some((c) => /^first name$/i.test(c)) && r.length > 2);
  if (at < 0) throw new Error('This isn’t LinkedIn’s connections file: it has no “First Name” column.');
  const headers = rows[at].map((h) => h.toLowerCase());
  const col = (test: RegExp) => headers.findIndex((h) => test.test(h));
  const cols = { first: col(/^first name/), last: col(/^last name/), company: col(/^company$/), position: col(/^position$/), email: col(/email/), date: col(/connected on/), url: col(/^url$|profile url/), school: col(/^(school|education|university|college)/) };
  return rows.slice(at + 1).flatMap((row, i) => {
    const get = (k: keyof typeof cols) => (cols[k] >= 0 ? row[cols[k]] || '' : '');
    const [firstName, lastName, company, url, school] = [get('first'), get('last'), get('company'), get('url'), get('school')];
    if (!firstName && !company) return [];
    const companyNormalized = company.toLowerCase().trim();
    return [{ id: `${firstName}_${lastName}_${companyNormalized}_${i}`, firstName, lastName, fullName: `${firstName} ${lastName}`.trim(), company, companyNormalized, position: get('position'), email: get('email').toLowerCase(), connectedOn: get('date'), ...(get('email') ? { emailFrom: 'file' as const } : {}), ...(url ? { url } : {}), ...(school ? { school } : {}) }];
  });
}

export async function findWarmPaths(targetCompanyName: string): Promise<WarmPathMatch[]> {
  const normTarget = targetCompanyName.toLowerCase().trim();
  if (!normTarget || normTarget.length < 2) return [];

  // Query all connections from IndexedDB
  const all = await db.connections.toArray();

  const matches: WarmPathMatch[] = [];

  for (const conn of all) {
    const comp = conn.companyNormalized;
    if (!comp) continue;

    if (comp === normTarget || comp.includes(normTarget) || normTarget.includes(comp)) {
      matches.push({
        connection: conn,
        matchType: 'DIRECT_COMPANY',
        matchScore: comp === normTarget ? 100 : 80,
      });
    }
  }

  // Sort highest match first
  return matches.sort((a, b) => b.matchScore - a.matchScore);
}

export function generateWarmReferralNote(
  connection: LinkedInConnection,
  jobTitle: string,
  userFullName: string
): string {
  const greeting = connection.firstName ? `Hey ${connection.firstName},` : 'Hi there,';
  return `${greeting}

Hope you're doing well! I saw that ${connection.company} is currently looking for a ${jobTitle} and immediately thought of you since you're on the team.

I've been working on relevant projects recently and would love to learn more about the team's engineering priorities. Would you be open to a quick 10-minute chat or passing along my resume for a referral?

Either way, hope all is great with you!

Best,
${userFullName || 'A Connection'}`;
}
