// What the user is looking for, said only where it is true of this job: the role they picked, an
// internship, their city or remote, when they can start. The message writer states it in a clause.
// Parts of the search that this job doesn't match are left out, never sent to the company.
import type { UserSettings } from '../db';
import { cityOf } from './discover/geo';
import { isGenericTarget, titleHasTarget } from './targets';

// "Front-end", "front end" and "frontend" are the same role.
const join = (s: string) => s.replace(/\b(front|back|full)[\s-]+(end|stack)\b/gi, '$1$2');
const INTERN = /\b(?:intern|interns|internship|trainee|apprentice(?:ship)?)\b/i;

/** The role the user wants that this job is one of, or undefined when it isn't. */
export function wantedRole(settings: Pick<UserSettings, 'chosenRoles' | 'targetRoles'>, jobTitle: string): string | undefined {
  const title = join(jobTitle);
  const hits = (role: string) => join(role).split(/[\s/-]+/).filter((w) => w && !isGenericTarget(w) && titleHasTarget(title, w.toLowerCase())).length;
  // Chosen titles read better in a sentence than search keywords ("Backend Engineer", not "golang").
  for (const list of [settings.chosenRoles, settings.targetRoles]) {
    const best = (list || []).map((role) => ({ role: role.trim(), n: hits(role) })).filter((r) => r.n > 0).sort((a, b) => b.n - a.n)[0];
    if (best) return best.role;
  }
  return undefined;
}

export function wantedFor(settings: UserSettings, job: { title: string; location?: string }): string | undefined {
  const role = wantedRole(settings, job.title);
  if (!role) return undefined;
  const search = settings.search;
  const internship = INTERN.test(job.title);
  const parts = [`${/^(?:[aeio]|ml\b|llm\b|nlp\b|seo\b|ui\b)/i.test(role) ? 'an' : 'a'} ${role} ${internship && !INTERN.test(role) ? 'internship' : INTERN.test(role) ? 'position' : 'role'}`];

  const location = job.location || '';
  const city = cityOf(search?.city || settings.preferredLocation || '');
  if (/remote|work from home|\bwfh\b/i.test(location)) {
    if (!search || search.workModes.includes('remote')) parts.push('working remotely');
  } else if (city && cityOf(location)?.name === city.name) parts.push(`in ${city.name}`);

  if (settings.earliestStart?.trim()) parts.push(`can start: ${settings.earliestStart.trim()}`);
  if (internship && settings.availableMonths) parts.push(`available for ${settings.availableMonths} months`);
  return parts.join('; ');
}
