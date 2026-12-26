// Learns from what the user does with their matches, on this computer: jobs like the ones they save or
// apply to move up a little, jobs like the ones they dismiss move down. It never hides anything.
import type { DiscoveredJob } from '../../db';
import { companyKey } from '../companyName';
import { isGenericTarget } from '../targets';

const LIKED = new Set<DiscoveredJob['status']>(['saved', 'applying', 'applied']);
const wordsOf = (title: string) => new Set((title.toLowerCase().match(/[a-z][a-z+#.]{2,}/g) || []).filter((w) => !isGenericTarget(w)));

export type Taste = (j: Pick<DiscoveredJob, 'title' | 'company'>) => { delta: number; reason?: string };

export function tasteFrom(rows: DiscoveredJob[]): Taste {
  const words = new Map<string, { liked: number; not: number }>();
  const companies = new Map<string, { liked: number; not: number }>();
  const add = (map: typeof words, key: string, liked: boolean) => {
    const c = map.get(key) ?? { liked: 0, not: 0 };
    c[liked ? 'liked' : 'not']++;
    map.set(key, c);
  };
  for (const j of rows) {
    const liked = LIKED.has(j.status);
    if (!liked && j.status !== 'dismissed') continue;
    add(companies, companyKey(j.company), liked);
    for (const w of wordsOf(j.title)) add(words, w, liked);
  }
  return ({ title, company }) => {
    const c = companies.get(companyKey(company));
    if (c && !c.liked && c.not >= 2) return { delta: -15, reason: 'You passed on this company before' };
    let sum = 0;
    // A word counts once it has come up three times and clearly leans one way.
    for (const w of wordsOf(title)) {
      const n = words.get(w);
      if (n && n.liked + n.not >= 3) sum += ((n.liked - n.not) / (n.liked + n.not)) * 5;
    }
    const delta = Math.round(Math.max(-8, Math.min(8, sum)));
    return { delta, reason: delta >= 4 ? 'Like jobs you saved' : undefined };
  };
}
