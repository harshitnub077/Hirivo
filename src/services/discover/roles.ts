// What a role is called. Companies name the same work many ways, so a search for "AI" also has to
// find "LLM Engineer", and one for "Frontend" has to find "React Developer". Related names count for
// less than the user's own words, and the match says which one it was.
import type { DiscoveredJob } from '../../db';
import { spelled } from '../targets';

export type JobKind = 'internship' | 'fulltime';
const INTERN = /\b(?:interns?|internships?|trainee|apprentice(?:ship)?|co-?op|working student|werkstudent)\b/i;

/** Internship or job, from what the site said, else from its title. */
export const kindOf = (j: Pick<DiscoveredJob, 'internship' | 'title' | 'posting'>): JobKind =>
  j.internship || INTERN.test(j.title) || /\bintern/i.test(j.posting?.employment || '') ? 'internship' : 'fulltime';

interface Family {
  when: RegExp; // the user's role names this field
  names: string[]; // other names in job titles; the first few are also typed into search boxes
}
const FAMILIES: Family[] = [
  { when: /\b(?:ai|ml|artificial intelligence|machine learning|deep learning|genai|llm|nlp|computer vision)\b/, names: ['machine learning', 'genai', 'nlp', 'computer vision', 'llm', 'ai', 'ml', 'deep learning', 'artificial intelligence', 'mlops', 'natural language', 'reinforcement learning', 'prompt engineer', 'applied scientist'] },
  { when: /\bdata scien|\bdata\b$/, names: ['data scientist', 'data science', 'machine learning', 'statistician', 'decision science'] },
  { when: /\bdata anal|analytics|business analy|business intelligence/, names: ['data analyst', 'business analyst', 'business intelligence', 'analytics', 'bi analyst', 'product analyst'] },
  { when: /\bdata engineer/, names: ['data engineer', 'data engineering', 'etl', 'analytics engineer', 'data platform'] },
  { when: /\bfrontend\b|\breact\b|\bangular\b|\bvue\b|\bui developer\b/, names: ['frontend', 'react', 'ui developer', 'web developer', 'javascript', 'angular', 'vue', 'next.js'] },
  { when: /\bbackend\b|\bnode\b|\bdjango\b|\bspring\b/, names: ['backend', 'node.js', 'python developer', 'java developer', 'golang', 'api developer', 'server side'] },
  { when: /\bfullstack\b|\bmern\b|\bweb\b/, names: ['fullstack', 'web developer', 'web development', 'mern', 'frontend', 'backend'] },
  { when: /\b(?:software|sde|swe|programmer)\b/, names: ['software engineer', 'software developer', 'sde', 'software development', 'fullstack', 'backend', 'swe', 'programmer', 'member of technical staff'] },
  { when: /\bdevops\b|\bsre\b|site reliability|\bcloud\b/, names: ['devops', 'site reliability', 'cloud engineer', 'platform engineer', 'sre', 'infrastructure engineer'] },
  { when: /\bandroid\b|\bios\b|\bflutter\b|\bmobile\b|react native/, names: ['mobile developer', 'android', 'ios', 'flutter', 'react native', 'mobile app'] },
  { when: /\bsecurity\b|\bcyber/, names: ['cyber security', 'cybersecurity', 'security analyst', 'penetration', 'soc analyst', 'appsec'] },
  { when: /\b(?:ui|ux)\b|product design/, names: ['ui/ux', 'product designer', 'ux designer', 'ui designer', 'interaction design'] },
  { when: /\bproduct manag|\bapm\b/, names: ['product manager', 'associate product manager', 'product management', 'apm', 'product analyst'] },
  { when: /\bmarketing\b|social media|\bseo\b|\bgrowth\b|\bcontent\b/, names: ['digital marketing', 'social media', 'growth', 'content', 'seo', 'performance marketing', 'brand'] },
  { when: /\bfinance\b|\baccount/, names: ['finance', 'accounting', 'financial analyst', 'investment', 'equity research'] },
  { when: /\bhr\b|human resources|\btalent\b|\brecruit/, names: ['human resources', 'talent acquisition', 'recruiter', 'people operations', 'hr'] },
];

/** Other names for the roles the user wants, leaving out the ones they gave. */
export function relatedNames(targets: string[]): string[] {
  const own = new Set(targets.map((t) => spelled(t)));
  const out: string[] = [];
  for (const t of own) for (const f of FAMILIES) if (f.when.test(t)) out.push(...f.names.filter((n) => !own.has(spelled(n))));
  return [...new Set(out)];
}

/** Years of experience a posting asks for, as its lowest figure; undefined when it doesn't say. */
export function yearsAsked(text: string): number | undefined {
  const found: number[] = [];
  for (const line of text.split(/[\n.;•]+/)) {
    // "Founded 10 years ago", "our team has 20 years of experience" are about the company.
    if (!/experience|\bexp\b/i.test(line) || /\b(?:we have|we've|our (?:team|founders|company)|founded|combined|years ago)\b/i.test(line)) continue;
    const m = line.match(/(\d{1,2})\s*\+?\s*(?:(?:-|–|to)\s*\d{1,2}\s*\+?\s*)?(?:years?|yrs?)\b/i);
    if (m && Number(m[1]) <= 15) found.push(Number(m[1]));
  }
  return found.length ? Math.max(...found.slice(0, 3)) : undefined;
}
