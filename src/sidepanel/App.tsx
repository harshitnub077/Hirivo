import React, { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { House, ListChecks, Search, Settings, Users } from 'lucide-react';
import { db, JobSnapshot } from '../db';
import { getSettings } from '../db/settings';
import { buildTracker } from '../services/tracker';
import { Mark } from './ui';
import { Toaster } from './toast';
import { ErrorBoundary } from './ErrorBoundary';
import { ConnectionsView } from './views/ConnectionsView';
import { HomeView } from './views/HomeView';
import { JobView } from './views/JobView';
import { MatchesView } from './views/MatchesView';
import { SettingsPage, SettingsView } from './views/SettingsView';
import { SetupView } from './views/SetupView';
import { TrackerView } from './views/TrackerView';
import { ActivePage, analyzeActivePage, getActivePage, jobIdFor } from './page';
import './styles/globals.css';

export type ViewId = 'home' | 'matches' | 'connections' | 'tracker' | 'job' | 'settings' | 'setup';
export type GoTo = (view: ViewId, page?: SettingsPage) => void;

const TABS: { id: ViewId; label: string; icon: typeof House }[] = [
  { id: 'home', label: 'Home', icon: House },
  { id: 'matches', label: 'Matches', icon: Search },
  { id: 'connections', label: 'Connections', icon: Users },
  { id: 'tracker', label: 'Tracker', icon: ListChecks },
];
const VIEWS: ViewId[] = ['home', 'matches', 'connections', 'tracker', 'job', 'settings', 'setup'];

/** Dev preview only: ?demo&view=matches opens a screen directly, for store screenshots. */
const startView = (): ViewId => {
  const v = import.meta.env.DEV ? new URLSearchParams(location.search).get('view') : null;
  return VIEWS.includes(v as ViewId) ? (v as ViewId) : 'home';
};

export const App: React.FC = () => {
  const [view, setView] = useState<ViewId>(startView);
  const [settingsPage, setSettingsPage] = useState<SettingsPage | null>(null);
  const [job, setJob] = useState<JobSnapshot | null>(null); // the job open in the Job view
  const [pageJob, setPageJob] = useState<JobSnapshot | null>(null); // what is saved for the open page
  const [page, setPage] = useState<ActivePage | null>(null);
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);

  const settings = useLiveQuery(() => getSettings(), []);
  const factRows = useLiveQuery(() => db.facts.toArray(), []);
  const facts = factRows ?? [];
  const resume = useLiveQuery(() => db.resumes.get('primary'), []);
  const voiceProfile = useLiveQuery(() => db.voiceProfiles.get('default'), []);
  const watchlist = useLiveQuery(() => db.watchlist.toArray(), []) ?? [];
  const work = useLiveQuery(async () => ({
    autopilot: await db.autopilot.toArray(),
    outreach: await db.outreach.toArray(),
    notes: await db.linkedinTasks.where('status').equals('todo').toArray(),
    discovered: await db.discovered.where('status').anyOf('applying', 'applied').toArray(),
  }), []) ?? { autopilot: [], outreach: [], notes: [], discovered: [] };

  const rows = buildTracker(work);
  const waiting = rows.filter((r) => r.stage === 'needs-you').length;
  const newRoles = watchlist.reduce((n, c) => n + c.newRoleIds.length, 0);

  useEffect(() => {
    document.documentElement.dataset.theme = settings?.theme || 'dark';
  }, [settings?.theme]);

  const goTo: GoTo = (next, p) => {
    setSettingsPage(next === 'settings' ? p ?? null : null);
    setView(next);
    document.querySelector('.content')?.scrollTo({ top: 0 });
  };

  // Know which page is open, so Home can offer to check it. The page itself is read only on a click.
  useEffect(() => {
    const sync = async () => {
      const p = await getActivePage();
      setPage(p);
      setScanError(null);
      const saved = p ? await db.jobs.get(jobIdFor(p.url)) : undefined;
      setPageJob(saved ?? null);
      if (import.meta.env.DEV && saved) setJob((j) => j ?? saved); // ?demo&view=job
    };
    sync();
    if (typeof chrome === 'undefined' || !chrome.tabs) return;
    const onActivated = () => sync();
    const onUpdated = (_id: number, info: chrome.tabs.TabChangeInfo) => info.url && sync();
    chrome.tabs.onActivated.addListener(onActivated);
    chrome.tabs.onUpdated.addListener(onUpdated);
    return () => {
      chrome.tabs.onActivated.removeListener(onActivated);
      chrome.tabs.onUpdated.removeListener(onUpdated);
    };
  }, []);

  const openJob = (j: JobSnapshot) => {
    setJob(j);
    goTo('job');
  };

  const checkPage = async () => {
    setScanning(true);
    setScanError(null);
    try {
      const read = await analyzeActivePage();
      setPageJob(read);
      openJob(read);
    } catch (err: any) {
      setScanError(err.message);
    } finally {
      setScanning(false);
    }
  };

  // Checks take a few seconds; if the user moved to another job meanwhile, save the result
  // without pulling the old job back onto the screen.
  const updateJob = async (next: JobSnapshot) => {
    setJob((current) => (current && current.id !== next.id ? current : next));
    setPageJob((current) => (current?.id === next.id ? next : current));
    await db.jobs.put(next);
  };

  // The toolbar badge counts due follow-ups and new roles; keep it in step with the panel.
  useEffect(() => {
    if (typeof chrome !== 'undefined' && chrome.runtime?.id) chrome.runtime.sendMessage({ action: 'REFRESH_BADGE' }).catch(() => undefined);
  }, [waiting, newRoles]);

  if (!settings || factRows === undefined) return null;

  const hasKey = Boolean(settings.groqApiKey || settings.geminiApiKey || settings.openrouterApiKey);
  const hasResume = facts.length > 0 || !!resume;
  const hasRoles = Boolean(settings.chosenRoles?.length || settings.targetRoles?.length);
  // New users start in Set up; anyone who already has the essentials never sees it.
  const shown: ViewId = view === 'home' && !settings.setupDone && !(hasKey && hasResume && hasRoles) ? 'setup' : view === 'job' && !job ? 'home' : view;

  const pageBar = { page, pageJob, scanning, error: scanError, onCheck: checkPage, onOpen: () => pageJob && openJob(pageJob) };
  const at = TABS.findIndex((t) => t.id === shown);

  return (
    <div className="shell">
      <header className="topbar">
        <button type="button" className="brand" onClick={() => goTo('home')} aria-label="Hirivo, go to Home">
          <Mark size={22} />
          <span>hirivo</span>
        </button>
        <div className="spacer" />
        {shown !== 'setup' && (
          <button type="button" className="btn icon ghost" aria-label="Settings" title="Settings" aria-pressed={shown === 'settings'} onClick={() => goTo(shown === 'settings' ? 'home' : 'settings')}>
            <Settings />
          </button>
        )}
      </header>

      <main className="content">
        <ErrorBoundary key={shown} onHome={shown === 'home' ? undefined : () => goTo('home')}>
        {shown === 'setup' && <SetupView settings={settings} hasKey={hasKey} hasResume={hasResume} goTo={goTo} />}
        {shown === 'home' && <HomeView settings={settings} work={work} rows={rows} ready={hasKey && hasResume && hasRoles} pageBar={pageBar} goTo={goTo} />}
        {shown === 'matches' && <MatchesView settings={settings} watchlist={watchlist} hasResume={hasResume} pageBar={pageBar} goTo={goTo} />}
        {shown === 'connections' && <ConnectionsView settings={settings} facts={facts} goTo={goTo} />}
        {shown === 'tracker' && <TrackerView rows={rows} settings={settings} goTo={goTo} />}
        {shown === 'job' && job && (
          <JobView
            key={job.id}
            job={job}
            onReread={page && jobIdFor(page.url) === job.id ? checkPage : undefined}
            scanning={scanning}
            onUpdateJob={updateJob}
            settings={settings}
            resume={resume ?? null}
            facts={facts}
            voiceProfile={voiceProfile}
            goTo={goTo}
          />
        )}
        {shown === 'settings' && <SettingsView page={settingsPage} onPage={setSettingsPage} settings={settings} resume={resume ?? null} facts={facts} voiceProfile={voiceProfile} goTo={goTo} />}
        </ErrorBoundary>
      </main>
      <Toaster />

      {shown !== 'setup' && (
        <nav className={at < 0 ? 'tabbar none' : 'tabbar'} aria-label="Main" style={{ '--i': Math.max(0, at), '--n': TABS.length } as React.CSSProperties}>
          {TABS.map(({ id, label, icon: Icon }) => (
            <button key={id} type="button" aria-current={shown === id ? 'page' : undefined} onClick={() => goTo(id)}>
              <Icon size={18} />
              {label}
              {id === 'tracker' && waiting > 0 && <span className="count" aria-label={`${waiting} need you`}>{waiting}</span>}
              {id === 'matches' && newRoles > 0 && <span className="dot fresh" aria-label={`${newRoles} new roles at companies you follow`} />}
            </button>
          ))}
        </nav>
      )}
    </div>
  );
};
