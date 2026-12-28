import { useEffect, useState } from 'react';
import { Zap } from 'lucide-react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, type AutopilotJob, type UserSettings } from '../../db';
import { patchSettings } from '../../db/settings';
import { AUTO_DEFAULTS, MAX_PER_DAY } from '../../services/autopilot/auto';
import { allowAnySite, canReadAnySite, finishForm, handToAutopilot, watchWork } from '../../services/autopilot/client';
import { AUTOMATION_DEFAULTS, jobIdOf } from '../../services/autopilot/queue';
import type { GoTo } from '../App';
import { Callout, Field } from '../ui';

export { AUTOMATION_DEFAULTS };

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

/** Standing permission for the two agreements nearly every form has. Off until the user turns it on. */
export function RoutineAgreements({ settings }: { settings: UserSettings }) {
  return (
    <label className="opt">
      <input type="checkbox" checked={Boolean(settings.acceptRoutine)} onChange={(e) => patchSettings({ acceptRoutine: e.target.checked })} />
      <span><b>Accept routine boxes for me</b><small>Only “I’ve read the privacy notice” and “my answers are true”. Without this, most applications stop there for you. Anything else, such as terms, background checks or marketing, always waits for you.</small></span>
    </label>
  );
}

/** Settings → Automation: what Hirivo may do once Start is pressed on Home. */
export function AutomationSettings({ settings }: { settings: UserSettings }) {
  const ap = { ...AUTOMATION_DEFAULTS, ...settings.autopilot };
  const set = (patch: Partial<typeof ap>) => patchSettings({ autopilot: { ...ap, ...patch } });
  const [anySite, setAnySite] = useState(true);
  useEffect(() => void canReadAnySite().then(setAnySite), []);
  const Row = ({ k, title, children }: { k: 'sendEmails' | 'linkedinNotes' | 'autoApply' | 'watch'; title: string; children: string }) => (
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
      <Field label="When an application is filled in">
        <select value={ap.autoSubmit ? 'auto' : 'ask'} onChange={(e) => set({ autoSubmit: e.target.value === 'auto' })}>
          <option value="ask">Ask me before it is submitted</option>
          <option value="auto">Submit it without asking</option>
        </select>
      </Field>
      <RoutineAgreements settings={settings} />
      <Row k="watch" title="Show me each application">It opens in a tab where you can watch every answer go in. If you go to another tab, Hirivo carries on without pulling you back.</Row>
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

/** Where one job is, on its own button: what Hirivo is doing, and what a press does now. */
function liveLabel(row: AutopilotJob): { text: string; title?: string; act?: () => void } | undefined {
  const { progress: p, watchTab } = row;
  if (row.status === 'queued') return { text: 'In the queue' };
  if (row.status === 'working')
    return { text: p?.total ? `Filling ${p.done} of ${p.total}` : /form|board/i.test(row.stage || '') ? 'Finding the form' : 'Checking the job', title: watchTab !== undefined ? 'Watch it' : undefined, act: watchTab !== undefined ? () => void watchWork(watchTab) : undefined };
  if (row.applied) return { text: 'Applied' };
  if (row.status === 'needs-you' && row.formUrl) return { text: row.ready ? 'Review and submit' : 'Finish it', title: 'Opens the filled-in form', act: () => void finishForm(row.id) };
  if (row.status === 'needs-you' && /^Apply on/.test(row.needs || '')) return { text: row.needs!, title: 'Press Apply there. If it opens the company’s site, Hirivo fills in the form.', act: () => void finishForm(row.id) };
  return undefined;
}

/** "Apply for me": one job, or all saved ones, start to finish. */
export function AutopilotButton({ jobs, settings, goTo, label = 'Apply for me', className = 'btn sm', compact = false }: { jobs: { url: string; title: string; company: string }[]; settings: UserSettings; goTo: GoTo; label?: string; className?: string; compact?: boolean }) {
  const [state, setState] = useState<'off' | 'taken' | 'already' | null>(null);
  const on = Boolean(settings.autopilot?.enabled);
  const hand = async () => {
    if (!on && state !== 'off') return setState('off');
    setState((await handToAutopilot(jobs)) ? 'taken' : 'already');
  };
  const ap = { ...AUTOMATION_DEFAULTS, ...settings.autopilot };
  const does = [ap.autoSubmit ? 'fill in and submit the application' : 'fill in the application and ask before submitting', ap.sendEmails && 'email the hiring people'].filter(Boolean).join(', and ');
  // One job: the button goes on to say how far it is.
  const row = useLiveQuery(() => (jobs.length === 1 ? db.autopilot.get(jobIdOf(jobs[0].url)) : undefined), [jobs.length, jobs[0]?.url]);
  const live = row && liveLabel(row);
  return (
    <>
      <button className={className} disabled={!jobs.length || (live ? !live.act : state === 'taken' || state === 'already')} aria-expanded={!on ? state === 'off' : undefined} title={live?.title ?? 'Opens the application, fills it in and asks before submitting'} onClick={live?.act ?? hand}>
        <Zap /> {live?.text ?? (state === 'taken' ? 'On it' : state === 'already' ? 'Already on it' : label)}
      </button>
      {state === 'off' && !on && (
        <div className="note stack fade-in" style={{ flexBasis: '100%', order: 9 }}>
          <p className="small">Hirivo is paused. For {jobs.length === 1 ? 'this job' : `these ${jobs.length} jobs`} only, it will {does}.</p>
          <div className="row" style={{ gap: 6 }}>
            <button className="btn sm primary" onClick={hand}>Go ahead</button>
            <button className="btn sm ghost" onClick={() => setState(null)}>Cancel</button>
          </div>
        </div>
      )}
      {!compact && (state === 'taken' || state === 'already') && <Callout tone="ok">Follow it in <button className="linklike" onClick={() => goTo('tracker')}>Tracker</button>.</Callout>}
    </>
  );
}
