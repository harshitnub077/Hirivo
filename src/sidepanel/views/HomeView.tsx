import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowRight, Briefcase, ChevronRight, Eye, GraduationCap, Pause, Play, ShieldCheck } from 'lucide-react';
import { db, type UserSettings } from '../../db';
import { patchSettings } from '../../db/settings';
import { MAX_PER_DAY, pickAutoMatches } from '../../services/autopilot/auto';
import { allowAnySite, canReadAnySite, handToAutopilot, pauseAutopilot, startAutopilot, watchWork } from '../../services/autopilot/client';
import { linkedInFirst, spread } from '../../services/discover';
import type { JobKind } from '../../services/discover/roles';
import { gmailConnected } from '../../services/gmail';
import { type TrackerInput, type TrackerRow } from '../../services/tracker';
import type { GoTo } from '../App';
import { Callout, CountUp, Progress, timeAgo } from '../ui';
import { MAX_READY } from '../../services/autopilot/queue';
import { AUTOMATION_DEFAULTS, RoutineAgreements } from './AutopilotViews';
import { KIND_LABEL, ofKind, searchCovers, shownKind } from './KindFilter';
import { MatchRow } from './MatchesView';
import { OpenQuestions } from './OpenQuestions';
import { PageBar, type PageBarProps } from './PageBar';
import { TrackerItem } from './TrackerView';
import { progressText, progressValue, useSearch } from './useSearch';

/** One cell of the status card: how many are new, and the way in. */
function Tile({ kind, icon, n, covered, onOpen }: { kind: JobKind; icon: React.ReactNode; n: number; covered: boolean; onOpen: (k: JobKind) => void }) {
  return (
    <button type="button" className="tile" onClick={() => onOpen(kind)}>
      <span className="tile-head">{icon} {KIND_LABEL[kind]} <ChevronRight className="go" aria-hidden="true" /></span>
      <span className="tile-num"><CountUp value={n} /></span>
      <span className="small muted">{n || covered ? 'new to look at' : 'not in your search yet'}</span>
    </button>
  );
}

/** Is it working, what did it find, and what needs me? */
export function HomeView({ settings, work, rows, ready, pageBar, goTo }: { settings: UserSettings; work: TrackerInput; rows: TrackerRow[]; ready: boolean; pageBar: PageBarProps; goTo: GoTo }) {
  const [confirming, setConfirming] = useState(false);
  const [anySite, setAnySite] = useState(true);
  useEffect(() => void canReadAnySite().then(setAnySite), [confirming]);
  const ap = { ...AUTOMATION_DEFAULTS, ...settings.autopilot };
  const on = ap.enabled;
  const limit = Math.min(ap.dailyLimit || MAX_PER_DAY, MAX_PER_DAY);
  const gmail = useLiveQuery(() => gmailConnected(), [settings.gmail?.email, settings.gmail?.needsReconnect]);
  const fresh = useLiveQuery(async () => (await db.discovered.where('status').equals('new').toArray()).filter((j) => j.kind !== 'company' && j.scamLevel !== 'risk' && j.openTo !== 'limited' && (j.source !== 'internshala' || j.record)).sort(linkedInFirst), []) ?? [];

  const kind = shownKind(settings);
  const best = spread(fresh.filter(ofKind(kind)));
  // One that only waits for an answer is under “Answer once” already.
  const needs = rows.filter((r) => r.stage === 'needs-you' && !(r.need?.kind === 'form' && r.auto?.asksOnly && !r.auto.tabId));
  const working = rows.find((r) => r.auto?.status === 'working');
  const solo = !on && Boolean(working?.auto?.solo); // one job the user handed over while paused
  const queued = rows.filter((r) => r.auto?.status === 'queued').length;
  const next = rows.find((r) => r.auto?.startsAt && r.auto.startsAt > Date.now());
  const messages = work.outreach.length;
  const replies = work.outreach.filter((o) => o.status === 'REPLIED').length;
  const applied = rows.filter((r) => r.applied).length;

  const { run, running, loaded, error: searchError, start: search } = useSearch();
  const start = async () => {
    const autopilot = { ...ap, enabled: true, autoApply: true };
    await patchSettings({ autopilot });
    setConfirming(false);
    const picks = pickAutoMatches(fresh, work.autopilot, { autopilot });
    await (picks.length ? handToAutopilot(picks.map((j) => ({ url: j.url, title: j.title, company: j.company })), { auto: true }) : startAutopilot(true));
    // Look for new jobs now, unless that was just done. The timer covers the rest of the day.
    if (!running && !(run?.finishedAt && !run.error && run.found > 0 && Date.now() - run.finishedAt < 10 * 60_000)) await search();
  };
  const pause = () => pauseAutopilot();
  const waitingForYes = rows.filter((r) => r.auto?.ready && r.stage === 'needs-you');
  const full = work.autopilot.filter((j) => j.status === 'needs-you' && j.ready && j.tabId !== undefined).length >= MAX_READY;

  const title = !ready ? 'Finish setting up' : solo ? 'Applying to one job' : on ? (working || queued ? 'Applying for you' : running ? 'Searching for you' : 'Watching for new jobs') : messages || applied ? 'Paused' : 'Ready when you are';
  const status = !ready
    ? 'A few things are missing before Hirivo can work for you.'
    : working
      ? [queued ? `${queued} more waiting.` : '', running ? progressText(run) : ''].filter(Boolean).join(' ')
      : running
      ? progressText(run)
      : on
        ? queued
            ? full ? `${waitingForYes.length} applications are filled in and wait for your yes. Submit or decline some and Hirivo goes on.` : next ? `Next: ${next.company}, at ${new Date(next.auto!.startsAt!).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}. A short wait between companies keeps it looking like a person.` : `${queued} waiting. Hirivo works on one company at a time.`
            : !loaded
              ? ''
              : !run?.finishedAt || run.error
              ? 'No search has finished yet.'
              : run.found === 0
                ? `Searched ${timeAgo(run.finishedAt)} and found nothing that fits. Try more days or more roles.`
                : `Searched ${timeAgo(run.finishedAt)}. It looks again every 2 hours and takes matches that score ${ap.minScore} or more.`
        : messages || applied
          ? 'Nothing is sent or submitted until you press Start.'
          : 'Press Start and Hirivo fills in applications for you to approve, and writes to hiring people.';
  const open = async (k: JobKind) => (await patchSettings({ matchKind: k }), goTo('matches'));

  return (
    <div className="view">
      <section className={`hero${on ? ' on' : ''}`}>
        {running && <Progress value={progressValue(run)} label="Search progress" />}
        <div className="hero-top">
          <h1 className="hero-title">{on && ready && <i className="live" aria-hidden="true" />}{title}</h1>
          {!ready ? (
            <button className="btn primary lg" onClick={() => goTo('setup')}>
              Finish setup <ArrowRight />
            </button>
          ) : on || solo ? (
            <button className="btn lg" onClick={pause}>
              <Pause /> Pause
            </button>
          ) : !confirming ? (
            <button className="btn primary lg" onClick={() => setConfirming(true)}>
              <Play /> Start
            </button>
          ) : null}
        </div>
        <p className="hero-status" aria-live="polite" hidden={!status}>
          {status}{' '}
          {on && ready && loaded && !running && !working && !queued && <button className="linklike" onClick={run?.found === 0 ? () => goTo('matches') : search}>{run?.found === 0 ? 'Change the search' : 'Search now'}</button>}
        </p>
        {working && (
          <div className="now-on" aria-live="polite">
            <div className="row">
              <div className="grow">
                <div className="h2 truncate">{working.company} <span className="muted">{working.title}</span></div>
                <div className="small muted truncate">{working.auto!.progress?.now ? `Answering: ${working.auto!.progress.now}` : `${working.auto!.stage || 'Starting'}…`}</div>
              </div>
              {working.auto!.watchTab !== undefined && <button className="btn sm" onClick={() => watchWork(working.auto!.watchTab!)}><Eye /> Watch</button>}
            </div>
            {working.auto!.progress && working.auto!.progress.total > 0 && (
              <>
                <Progress value={(working.auto!.progress.done / working.auto!.progress.total) * 100} label="Questions answered" />
                <span className="small muted num">{working.auto!.progress.done} of {working.auto!.progress.total} answered</span>
              </>
            )}
          </div>
        )}
        {on && searchError && <Callout tone="caution">{searchError}</Callout>}

        {confirming && (
          <div className="confirm fade-in" role="group" aria-label="Before you start">
            <div className="h2">Until you press Pause, Hirivo will</div>
            <ul className="checklist">
              <li className="ok"><ShieldCheck /><span>Work through your {ap.jobKind ? KIND_LABEL[ap.jobKind].toLowerCase() : 'matches'}, up to {limit} companies a day, skipping listings that look fake.</span></li>
              <li className={gmail && ap.sendEmails ? 'ok' : 'neutral'}>
                <ShieldCheck />
                <span>
                  {!ap.sendEmails ? 'Not send emails (turned off in Settings → Automation).' : gmail ? <>Email founders and hiring people from <b>{gmail.email}</b> with your resume, without asking each time.</> : <>Not send emails yet: Gmail isn't connected. <button className="linklike" onClick={() => goTo('settings', 'gmail')}>Connect it</button></>}
                </span>
              </li>
              <li className="ok"><ShieldCheck /><span>Fill in applications in a tab you can watch, every step of the form, and {ap.autoSubmit ? 'submit them without asking' : <>ask you <b>before each one is submitted</b></>}. It leaves CAPTCHAs, sign-ins and questions only you can answer to you, and learns from what you type.</span></li>
              <li className="ok"><ShieldCheck /><span>Write LinkedIn notes for you to send. It never acts on LinkedIn.</span></li>
              {!anySite && <li className="neutral"><ShieldCheck /><span>Skip forms on companies’ own websites, because it can’t open those yet. <button className="linklike" onClick={async () => setAnySite(await allowAnySite())}>Allow it</button></span></li>}
            </ul>
            <RoutineAgreements settings={settings} />
            <div className="row">
              <button className="btn primary" onClick={start}>
                <Play /> Start now
              </button>
              <button className="btn ghost" onClick={() => setConfirming(false)}>Not yet</button>
              <span className="spacer" />
              <button className="linklike small" onClick={() => goTo('settings', 'automation')}>Change this</button>
            </div>
          </div>
        )}
        {ready && (
          <div className="tiles">
            <Tile kind="internship" icon={<GraduationCap />} n={fresh.filter(ofKind('internship')).length} covered={searchCovers(settings, 'internship')} onOpen={open} />
            <Tile kind="fulltime" icon={<Briefcase />} n={fresh.filter(ofKind('fulltime')).length} covered={searchCovers(settings, 'fulltime')} onOpen={open} />
          </div>
        )}
      </section>

      <PageBar {...pageBar} />

      {on && settings.gmail?.needsReconnect && (
        <Callout tone="caution">
          Gmail signed out, so emails are on hold. <button className="linklike" onClick={() => goTo('settings', 'gmail')}>Reconnect</button>
        </Callout>
      )}

      <OpenQuestions />

      {needs.length > 0 && (
        <section className="part">
          <div className="part-head">
            <h2 className="h1">Needs you <span className="n">{needs.length}</span></h2>
            {needs.length > 4 && <button className="linklike small" onClick={() => goTo('tracker')}>All {needs.length}</button>}
          </div>
          <div className="list">
            {needs.slice(0, 4).map((r) => <TrackerItem key={r.key} row={r} settings={settings} />)}
          </div>
        </section>
      )}

      <section className="part">
        <div className="part-head">
          <h2 className="h1">Best new {kind ? KIND_LABEL[kind].toLowerCase() : 'matches'}</h2>
          {best.length > 0 && <button className="linklike small" onClick={() => goTo('matches')}>All {best.length}</button>}
        </div>
        {best.length ? (
          <div className="list">{best.slice(0, 3).map((j) => <MatchRow key={j.id} job={j} settings={settings} goTo={goTo} />)}</div>
        ) : (
          <div className="panel row between">
            <p className="small muted">{running ? progressText(run) : kind ? `No new ${KIND_LABEL[kind].toLowerCase()} right now.` : 'Nothing new right now.'}</p>
            {!running && <button className="btn sm" onClick={search}>Search now</button>}
          </div>
        )}
      </section>

      {(messages > 0 || applied > 0) && (
        <section className="part">
        <div className="part-head">
          <h2 className="h1">So far</h2>
          <button className="linklike small" onClick={() => goTo('tracker')}>Tracker</button>
        </div>
        <dl className="totals">
          <div><dt>Messages</dt><dd className="num">{messages}</dd></div>
          <div><dt>Applied</dt><dd className="num">{applied}</dd></div>
          <div><dt>Replies</dt><dd className="num">{replies}{messages ? <small> {Math.round((replies / messages) * 100)}%</small> : null}</dd></div>
        </dl>
        </section>
      )}
    </div>
  );
}
