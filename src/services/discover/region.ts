// Where a job is, and whether someone in India can take it. Read from what the listing says about
// its place, never assumed: a remote job that names other countries is "limited", and one that names
// none is "unclear".
import type { DiscoveredJob } from '../../db';
import type { RawJob } from './types';
import { cityOf } from './geo';

export type OpenTo = NonNullable<DiscoveredJob['openTo']>;

const INDIA = /\bindia\b|bengaluru|bangalore|mumbai|\bdelhi\b|\bncr\b|gurgaon|gurugram|noida|hyderabad|pune|chennai|kolkata|ahmedabad|kochi|jaipur/i;
const ANYWHERE = /worldwide|anywhere|\bglobal(?:ly)?\b|\bapac\b|\basia\b|remote\s*\(?any/i;
/** Sites that only list roles for people in India, or are always asked for India. */
const INDIA_SITES = new Set(['naukri', 'internshala', 'unstop', 'indeed']);

export const isRemote = (job: Pick<RawJob, 'location' | 'remote'>) => job.remote || /remote|work from home|\bwfh\b/i.test(job.location);
export const inIndia = (location: string) => cityOf(location)?.country === 'India' || INDIA.test(location);

export function regionOf(job: Pick<RawJob, 'location' | 'remote' | 'source'>, scope?: string): { region: 'india' | 'abroad'; openTo: OpenTo } {
  if (inIndia(job.location) || INDIA_SITES.has(job.source) || (job.source === 'linkedin' && scope !== 'remote')) return { region: 'india', openTo: 'india' };
  if (ANYWHERE.test(job.location)) return { region: 'abroad', openTo: 'anywhere' };
  const place = job.location.replace(/\b(?:fully|100%|remote|hybrid|first|friendly|work from home|wfh|only|telecommute)\b/gi, '').replace(/[^\p{L}]+/gu, '');
  return { region: 'abroad', openTo: isRemote(job) && !place ? 'unclear' : 'limited' };
}

/** Why few people are likely to be competing for it. Only from numbers a site gives. */
export function quietReason(j: Pick<DiscoveredJob, 'applicants' | 'teamSize' | 'posting' | 'companySize'>): string | undefined {
  const said = j.posting?.applicants;
  if (said && /first\s+25/i.test(said)) return 'Fewer than 25 applicants';
  const n = j.applicants ?? (said && !/over|\+/i.test(said) ? Number(said.replace(/\D/g, '')) || undefined : undefined);
  if (n !== undefined && n <= 25) return `${n} ${n === 1 ? 'applicant' : 'applicants'} so far`;
  if (j.teamSize && j.teamSize <= 50) return j.companySize ? `Team of ${j.companySize}` : `Team of ${j.teamSize}`;
  return undefined;
}
