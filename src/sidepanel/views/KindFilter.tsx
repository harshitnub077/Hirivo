import type { DiscoveredJob, UserSettings } from '../../db';
import { patchSettings } from '../../db/settings';
import { searchDefaults } from '../../services/discover';
import { kindOf, type JobKind } from '../../services/discover/roles';
import { Segmented } from '../ui';
import { AUTOMATION_DEFAULTS } from './AutopilotViews';

export const KIND_LABEL: Record<JobKind, string> = { internship: 'Internships', fulltime: 'Jobs' };

/** The kind being shown: the user's pick, else the only one the search looks for, else both. */
export function shownKind(settings: UserSettings): JobKind | undefined {
  return settings.matchKind;
}
export const ofKind = (kind: JobKind | undefined) => (j: DiscoveredJob) => !kind || kindOf(j) === kind;
/** False when the saved search never asks for this kind, so an empty list means "not searched". */
export function searchCovers(settings: UserSettings, kind: JobKind | undefined): boolean {
  const asks = searchDefaults(settings).jobType;
  return asks === 'both' || !kind || asks === kind;
}

/** Looks for both from now on. Automation keeps to the kind it had, so it never starts on the other by surprise. */
export async function searchBoth(settings: UserSettings): Promise<void> {
  const search = searchDefaults(settings);
  if (search.jobType === 'both') return;
  await patchSettings({ search: { ...search, jobType: 'both' }, autopilot: { ...AUTOMATION_DEFAULTS, ...settings.autopilot, jobKind: settings.autopilot?.jobKind ?? search.jobType } });
}

/** Internships, jobs, or both. One choice, the same on every screen. */
export function KindFilter({ settings, jobs, onChange }: { settings: UserSettings; jobs: DiscoveredJob[]; onChange?: () => void }) {
  const count = (kind: JobKind) => jobs.filter(ofKind(kind)).length;
  const label = (kind: JobKind) => (count(kind) ? `${KIND_LABEL[kind]} ${count(kind)}` : KIND_LABEL[kind]);
  return (
    <Segmented<JobKind | 'both'>
      label="Internships or jobs"
      value={shownKind(settings) ?? 'both'}
      onChange={(v) => (void patchSettings({ matchKind: v === 'both' ? undefined : v }), onChange?.())}
      options={[
        { value: 'both', label: 'All' },
        { value: 'internship', label: label('internship') },
        { value: 'fulltime', label: label('fulltime') },
      ]}
    />
  );
}
