// Is the company behind an Internshala listing really hiring? Internshala shows each company's record:
// since when, how many listings, how many hired. In a sample of 12 AI listings on 2026-12-26, nine
// came from companies claiming thousands of hires in months, which is what sellers of certificates
// look like, not employers. This reads that record and says what it says.
export interface InternshalaRecord {
  since?: string;
  listings: number;
  hired: number;
  applicants?: number;
  description: string;
}

const num = (s: string | undefined) => Number((s || '').replace(/\D/g, '')) || 0;

export function parseInternshalaRecord(html: string): InternshalaRecord | null {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const text = (e: Element | null) => (e?.textContent || '').replace(/\s+/g, ' ').trim();
  const activity = text(doc.querySelector('.activity_section'));
  const about = text(doc.querySelector('.internship_details'));
  if (!activity && !about) return null; // not a listing page
  const applicants = text(doc.body).match(/([\d,]+)\+? applicants?\b/)?.[1];
  return {
    since: activity.match(/since ([A-Z][a-z]+ \d{4})/)?.[1],
    listings: num(activity.match(/([\d,]+) opportunit/)?.[1]),
    hired: num(activity.match(/([\d,]+) candidates? hired/)?.[1]),
    applicants: applicants ? num(applicants) : undefined,
    description: about.slice(0, 6000),
  };
}

const n = (x: number) => x.toLocaleString('en-IN');

export function judgeRecord(r: InternshalaRecord): { tone?: 'risk' | 'caution'; note: string } {
  const since = r.since ? ` since ${r.since}` : '';
  if (r.hired >= 300 && r.hired / Math.max(1, r.listings) >= 10)
    return { tone: 'risk', note: `Internshala says this company hired ${n(r.hired)} people from ${n(r.listings)} listings${since}. That fits companies handing out certificates, not jobs.` };
  if (r.listings >= 30 && !r.hired) return { tone: 'risk', note: `${n(r.listings)} listings on Internshala${since} and nobody shown as hired.` };
  if (!r.hired) return { tone: 'caution', note: `No record of hiring anyone on Internshala${since}. Look the company up before you apply.` };
  return { note: `On Internshala${since}: ${n(r.listings)} ${r.listings === 1 ? 'listing' : 'listings'}, ${n(r.hired)} hired.` };
}
