import { useEffect, useState } from 'react';
import { Zap } from 'lucide-react';
import type { UserSettings } from '../../db';
import { patchSettings } from '../../db/settings';
import { AUTO_DEFAULTS, MAX_PER_DAY } from '../../services/autopilot/auto';
import { allowAnySite, canReadAnySite, handToAutopilot } from '../../services/autopilot/client';
import type { GoTo } from '../App';
import { Callout, Field } from '../ui';

export const AUTOMATION_DEFAULTS = { enabled: false, sendEmails: true, submitForms: true, peoplePerCompany: 2, linkedinNotes: true, autoApply: false, minScore: AUTO_DEFAULTS.minScore };

const clamp = (v: string, fallback: number) => Math.max(1, Math.min(MAX_PER_DAY, Math.round(Number(v)) || fallback));

/** Companies and emails a day, and people per company: the three numbers that decide the pace. */
export function DailyLimits({ settings }: { settings: UserSettings }) {
  const ap = { ...AUTOMATION_DEFAULTS, ...settings.autopilot };
  const companies = ap.dailyLimit || MAX_PER_DAY;
  const emails = settings.dailySendCap || 15;
  const set = (patch: Partial<NonNullable<UserSettings['autopilot']>>) => patchSettings({ autopilot: { ...ap, ...patch } });
  const reach = Math.min(companies, Math.floor(emails / ap.peoplePerCompany));
  return (
    <div className="stack">
      <div className="h2">Daily pace</div>
      <div className="grid-3">
        <Field label="Companies"><input type="number" min={1} max={MAX_PER_DAY} key={companies} defaultValue={companies} onBlur={(e) => set({ dailyLimit: clamp(e.target.value, MAX_PER_DAY) })} /></Field>
        <Field label="Emails"><input type="number" min={1} max={100} key={emails} defaultValue={emails} onBlur={(e) => patchSettings({ dailySendCap: clamp(e.target.value, 15) })} /></Field>
        <Field label="People each">
          <select value={ap.peoplePerCompany} onChange={(e) => set({ peoplePerCompany: Number(e.target.value) })}>{[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}</option>)}</select>
        </Field>
      </div>
      <p className="small muted">
        {reach < companies ? `Emails cover about ${reach} of ${companies} companies; the rest still get an application and LinkedIn notes.` : `Enough emails for all ${companies} companies.`}
        {emails > 30 ? ' A Gmail account that suddenly sends this many can land in spam. Start near 20 and build up over two weeks.' : ''}
        {companies >= 50 ? ` ${companies} companies take about ${Math.round((companies * 3) / 60)} hours with Chrome open.` : ''}
      </p>
    </div>
  );
}

/** Settings → Automation: what Hirivo may do once Start is pressed on Home. */
export function AutomationSettings({ settings }: { settings: UserSettings }) {
  const ap = { ...AUTOMATION_DEFAULTS, ...settings.autopilot };
  const set = (patch: Partial<typeof ap>) => patchSettings({ autopilot: { ...ap, ...patch } });
  const [anySite, setAnySite] = useState(true);
  useEffect(() => void canReadAnySite().then(setAnySite), []);
  const Row = ({ k, title, children }: { k: 'sendEmails' | 'submitForms' | 'linkedinNotes' | 'autoApply'; title: string; children: string }) => (
    <label className="opt">
      <input type="checkbox" checked={Boolean(ap[k])} onChange={(e) => set({ [k]: e.target.checked })} />
      <span><b>{title}</b><small>{children}</small></span>
    </label>
  );
  return (
    <div className="stack">
      <Callout tone={ap.enabled ? 'ok' : 'neutral'}>{ap.enabled ? 'Automation is on. Pause it on Home.' : 'Automation is off. Press Start on Home to turn it on.'}</Callout>
      {!anySite && (
        <Callout tone="caution">
          Hirivo can't read company websites yet, so it finds few people. <button className="linklike" onClick={async () => setAnySite(await allowAnySite())}>Allow it</button>
        </Callout>
      )}
      <Row k="autoApply" title="Take new matches by itself">After each search, new jobs above the score below. Off: only jobs you hand over.</Row>
      <Row k="sendEmails" title="Send emails">To founders, HR and hiring managers, at verified work addresses only, with your resume attached.</Row>
      <Row k="submitForms" title="Submit applications">When every required question is answered. Off: Hirivo fills the form and you press Submit.</Row>
      <Row k="linkedinNotes" title="Write LinkedIn notes">For you to send. Hirivo never acts on LinkedIn.</Row>
      <Field label="Apply to">
        <select value={ap.jobKind ?? ''} onChange={(e) => set({ jobKind: (e.target.value || undefined) as typeof ap.jobKind })}>
          <option value="">Internships and jobs</option>
          <option value="internship">Internships only</option>
          <option value="fulltime">Jobs only</option>
        </select>
      </Field>
      <Field label="Lowest match score to take">
        <select value={ap.minScore ?? AUTO_DEFAULTS.minScore} onChange={(e) => set({ minScore: Number(e.target.value) })}>{[40, 50, 60, 70, 80, 90].map((n) => <option key={n} value={n}>{n}</option>)}</select>
      </Field>
      <div className="divider" />
      <DailyLimits settings={settings} />
      <p className="small muted">Follow-ups on day 4 and day 9 go out in the same thread and stop when someone replies. At most {AUTO_DEFAULTS.perCompanyPerWeek} roles per company a week.</p>
    </div>
  );
}

/** "Let Hirivo handle it": one job, or all saved ones, start to finish. */
export function AutopilotButton({ jobs, settings, goTo, label = 'Handle it', className = 'btn sm', compact = false }: { jobs: { url: string; title: string; company: string }[]; settings: UserSettings; goTo: GoTo; label?: string; className?: string; compact?: boolean }) {
  const [state, setState] = useState<'off' | 'taken' | 'already' | null>(null);
  const on = Boolean(settings.autopilot?.enabled);
  const hand = async () => {
    if (!on) return setState('off');
    setState((await handToAutopilot(jobs)) ? 'taken' : 'already');
  };
  return (
    <>
      <button className={className} disabled={!jobs.length || (on && state !== null)} title="Finds the founders and hiring people, writes to them, and applies" onClick={hand}>
        <Zap /> {on && state ? (state === 'taken' ? 'On it' : 'Already on it') : label}
      </button>
      {state === 'off' && !on && (compact ? <button className="linklike small" onClick={() => goTo('home')}>Press Start first</button> : <Callout tone="caution">Hirivo is paused. <button className="linklike" onClick={() => goTo('home')}>Press Start on Home</button> first.</Callout>)}
      {!compact && on && state && <Callout tone="ok">Follow it in <button className="linklike" onClick={() => goTo('tracker')}>Tracker</button>.</Callout>}
    </>
  );
}
