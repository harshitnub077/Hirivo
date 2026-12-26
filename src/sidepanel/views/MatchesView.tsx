import { useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Bookmark, BookmarkCheck, Check, ChevronDown, ExternalLink, Link2, Search, SlidersHorizontal, UserRound, X } from 'lucide-react';
import { db, type DiscoveredJob, type UserSettings, type WatchlistCompany } from '../../db';
import { isLinkedInPost, linkedInPostSearchUrl } from '../../services/contacts/linkedinPosts';
import { getMatchProfile, isOnLinkedIn, linkedInFirst, searchDefaults, setJobStatus, spread } from '../../services/discover';
import { linkedInJobsPage } from '../../services/discover/sources/linkedin';
import { kindOf } from '../../services/discover/roles';
import { quietReason } from '../../services/discover/region';
import { postsWebSearchUrl } from '../../services/hiringPosts';
import { relevantPosts } from '../../services/linkedinCompany';
import { openUrl } from '../../services/outreach';
import type { GoTo } from '../App';
import { toast } from '../toast';
import { Avatar, Callout, collapse, Empty, Field, Progress, Score, Segmented, SkeletonRows, timeAgo, toneForScore } from '../ui';
import { AutopilotButton } from './AutopilotViews';
import { KIND_LABEL, KindFilter, ofKind, searchBoth, searchCovers, shownKind } from './KindFilter';
import { LeadDetails, Link, Post } from './LeadDetails';
import { PageBar, type PageBarProps } from './PageBar';
import { SearchCard } from './SearchCard';
import { progressText, progressValue, useSearch } from './useSearch';
import { WatchlistPanel } from './WatchlistPanel';

type Filter = 'new' | 'saved' | 'companies';
type From = 'linkedin' | 'posts' | 'other';
type Place = 'all' | 'india' | 'abroad';
type Sort = 'best' | 'newest';

const newest = (a: DiscoveredJob, b: DiscoveredJob) => (b.postedAt || 0) - (a.postedAt || 0);
const has = (j: DiscoveredJob, q: string) => `${j.title} ${j.company} ${j.location} ${j.tags.join(' ')} ${j.snippet || ''}`.toLowerCase().includes(q);

/** Which jobs are worth it? One list, best first, likely fakes hidden. */
export function MatchesView({ settings, watchlist, hasResume, pageBar, goTo }: { settings: UserSettings; watchlist: WatchlistCompany[]; hasResume: boolean; pageBar: PageBarProps; goTo: GoTo }) {
  const [filter, setFilter] = useState<Filter>('new');
  const [picked, setPicked] = useState<From | null>(null);
  const [place, setPlace] = useState<Place>('all');
  const [quiet, setQuiet] = useState(false);
  const [paid, setPaid] = useState(false);
  const [sort, setSort] = useState<Sort>('best');
  const [typed, setTyped] = useState('');
  const [filtering, setFiltering] = useState(false);
  const [finding, setFinding] = useState(false);
  const [showLimited, setShowLimited] = useState(false);
  const [showFakes, setShowFakes] = useState(false);
  const [limit, setLimit] = useState(30);

  const loaded = useLiveQuery(() => db.discovered.toArray(), []);
  const jobs = [...(loaded ?? [])].sort(linkedInFirst);
  const pages = useLiveQuery(() => db.companyPages.toArray(), []) ?? [];
  const fetchRows = useLiveQuery(() => db.sourceFetches.toArray(), []);
  const lastRun = Math.max(0, ...(fetchRows ?? []).map((f) => f.fetchedAt));
  const hasRoles = Boolean(settings.targetRoles?.length || settings.chosenRoles?.length);
  const newRoles = watchlist.reduce((n, c) => n + c.newRoleIds.length, 0);

  const { run, running, loaded: runLoaded, error: searchError, start: search } = useSearch();
  const summary = run?.finishedAt && !run.error && Date.now() - run.finishedAt < 10 * 60_000
    ? `${run.found} matches, ${run.added} new.${run.flagged ? ` ${run.flagged} looked fake and ${run.flagged === 1 ? 'is' : 'are'} hidden.` : ''}${run.started ? ` Hirivo is working on ${run.started} of them.` : ''}`
    : null;

  // Search by itself when the list is older than 2 hours. Waits for the fetch log to load: before
  // that, lastRun reads as "never" and every open re-searched.
  useEffect(() => {
    if (fetchRows === undefined || !runLoaded) return;
    if (hasResume && hasRoles && Date.now() - lastRun > 2 * 3_600_000 && !running) search();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fetchRows === undefined || !runLoaded, hasResume, settings.targetRoles?.join(','), JSON.stringify(settings.search), settings.smallTeamsOnly]);

  const kind = shownKind(settings);
  const q = typed.trim().toLowerCase();
  const all = jobs.filter((j) => j.kind !== 'company');
  const real = all.filter((j) => ofKind(kind)(j) && (!q || has(j, q)));
  const fakes = real.filter((j) => j.status === 'new' && j.scamLevel === 'risk');
  const isPost = (j: DiscoveredJob) => isLinkedInPost(j.url);
  // An Internshala company is shown once its hiring record has been checked, not before.
  const unchecked = real.filter((j) => j.status === 'new' && j.source === 'internshala' && !j.record && j.scamLevel !== 'risk').length;
  const trusted = real.filter((j) => j.status === 'new' && j.scamLevel !== 'risk' && !isPost(j) && (j.source !== 'internshala' || j.record));
  const inPlace = (j: DiscoveredJob) => place === 'all' || (j.region ?? 'india') === place;
  const filtered = trusted.filter((j) => inPlace(j) && (!quiet || quietReason(j)) && (!paid || (j.salary && !/unpaid/i.test(j.salary))));
  const narrowed = [place !== 'all', quiet, paid].filter(Boolean).length;
  const clear = () => (setFinding(false), setPlace('all'), setQuiet(false), setPaid(false), setTyped(''));
  const fresh = filtered.filter((j) => j.openTo !== 'limited');
  const limited = filtered.filter((j) => j.openTo === 'limited');
  const saved = real.filter((j) => j.status === 'saved');
  const startups = jobs.filter((j) => j.kind === 'company' && j.status !== 'dismissed');
  const posts = real.filter((j) => isPost(j) && j.scamLevel !== 'risk' && (j.status === 'saved' || j.status === 'new')).sort((a, b) => (b.postedAt || 0) - (a.postedAt || 0));
  const companyPosts = relevantPosts(pages, settings.targetRoles || []);
  const fromLinkedIn = fresh.filter(isOnLinkedIn);
  const others = fresh.filter((j) => !isOnLinkedIn(j));
  const from: From = picked ?? (fromLinkedIn.length || !others.length ? 'linkedin' : 'other');
  const inOrder = (l: DiscoveredJob[]) => (sort === 'newest' ? [...l].sort(newest) : spread(l));
  const list = from === 'linkedin' ? inOrder(fromLinkedIn) : showLimited ? [...inOrder(others), ...limited] : inOrder(others);
  const covered = searchCovers(settings, kind);
  const forKind = (j: DiscoveredJob) => j.status === 'new' && j.scamLevel !== 'risk' && j.openTo !== 'limited' && (j.source !== 'internshala' || !!j.record);
  const shown = filter === 'saved' ? saved : showFakes ? [...fakes.filter((j) => isOnLinkedIn(j) === (from === 'linkedin') && inPlace(j)), ...list] : list;
  const linkedIn = fetchRows?.find((f) => f.id === 'linkedin');
  const slowed = !running && Boolean(linkedIn?.limited || linkedIn?.error);
  const postSearch = fetchRows?.find((f) => f.id === 'posts');
  const role = settings.chosenRoles?.[0] || settings.targetRoles?.[0];
  const postsForInterns = (kind ?? searchDefaults(settings).jobType) !== 'fulltime';

  return (
    <div className="view">
      <SearchCard settings={settings} running={running} onSearch={search} />
      <PageBar {...pageBar} saveOnly onSaved={() => setFilter('saved')} />
      {running ? <div className="searching"><p className="small muted" aria-live="polite">{progressText(run)}</p><Progress value={progressValue(run)} label="Search progress" /></div> : searchError ? <Callout tone="caution">{searchError}</Callout> : summary && <Callout tone="ok">{summary}</Callout>}

      <KindFilter settings={settings} jobs={filter === 'saved' ? all.filter((j) => j.status === 'saved') : all.filter(forKind)} onChange={() => setLimit(30)} />

      <Segmented<Filter>
        variant="tabs"
        label="Show"
        value={filter}
        onChange={setFilter}
        options={[
          { value: 'new', label: 'New', n: trusted.filter((j) => j.openTo !== 'limited').length + posts.filter((j) => j.status === 'new').length },
          { value: 'saved', label: 'Saved', n: saved.length },
          { value: 'companies', label: newRoles ? `Companies · ${newRoles} new` : 'Companies' },
        ]}
      />

      {filter === 'new' && (
        <div className="toolbar">
          <div className="row grow" style={{ gap: 6 }} role="group" aria-label="Where from">
            {([['linkedin', 'LinkedIn', 'Jobs on LinkedIn', fromLinkedIn.length], ['posts', 'Posts', 'Hiring posts', posts.length + companyPosts.length], ['other', 'Other', 'Other sites', others.length]] as const).map(([f, label, full, n]) => (
              <button key={f} type="button" className={`chip${from === f ? ' on' : ''}`} aria-pressed={from === f} aria-label={`${full}${n ? `, ${n}` : ''}`} title={full} onClick={() => (setPicked(f), setLimit(30))}>{label} {n > 0 && <span className="n">{n}</span>}</button>
            ))}
          </div>
          {all.length > 0 && <button type="button" className={`btn sm icon${q ? ' on' : ' ghost'}`} aria-label="Search your matches" title="Search your matches" aria-expanded={finding || !!q} onClick={() => (setFinding(!(finding || q)), setTyped(''))}>{finding || q ? <X /> : <Search />}</button>}
          {all.length > 0 && from !== 'posts' && (
            <button type="button" className={`btn sm icon${narrowed ? ' on' : ' ghost'}`} aria-label={narrowed ? `Filters, ${narrowed} on` : 'Filters'} title="Filters" aria-expanded={filtering} onClick={() => setFiltering(!filtering)}>
              <SlidersHorizontal />{narrowed > 0 && <span className="badge">{narrowed}</span>}
            </button>
          )}
        </div>
      )}
      {all.length > 0 && (filter === 'saved' ? saved.length > 5 || !!q : filter === 'new' && (finding || !!q)) && (
        <input type="search" className="fade-in" autoFocus={filter === 'new'} value={typed} onChange={(e) => (setTyped(e.target.value), setLimit(30))} placeholder="Title, company or skill" aria-label="Search your matches" />
      )}
      {filter === 'new' && filtering && from !== 'posts' && (
        <div className="note stack fade-in">
          <div className="grid-2">
            <Field label="Where">
              <select value={place} onChange={(e) => { const v = e.target.value as Place; setPlace(v); setLimit(30); if (v === 'abroad') setPicked('other'); }}>
                <option value="all">India and abroad</option>
                <option value="india">India</option>
                <option value="abroad">Abroad</option>
              </select>
            </Field>
            <Field label="Sort by">
              <select value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
                <option value="best">Best match</option>
                <option value="newest">Newest</option>
              </select>
            </Field>
          </div>
          <label className="row small"><input type="checkbox" checked={quiet} onChange={(e) => (setQuiet(e.target.checked), setLimit(30))} /> Less competition: up to 25 applicants, or a team of up to 50</label>
          <label className="row small"><input type="checkbox" checked={paid} onChange={(e) => (setPaid(e.target.checked), setLimit(30))} /> Says what it pays</label>
          {narrowed > 0 && <button className="linklike small" style={{ alignSelf: 'flex-start' }} onClick={clear}>Clear filters</button>}
        </div>
      )}
      {filter === 'new' && kind && !covered && !running && (
        <div className="note stack">
          <p className="small">Your search only looks for {kind === 'fulltime' ? 'internships' : 'jobs'}. Hirivo can look for both from now on.{settings.autopilot?.enabled ? ` Automation keeps applying to ${kind === 'fulltime' ? 'internships' : 'jobs'} only.` : ''}</p>
          <button className="btn primary" style={{ alignSelf: 'flex-start' }} onClick={async () => (await searchBoth(settings), await search())}><Search /> Find {KIND_LABEL[kind].toLowerCase()} too</button>
        </div>
      )}
      {filter === 'new' && from === 'linkedin' && slowed && (
        <Callout tone="caution">
          LinkedIn asked Hirivo to slow down{fromLinkedIn.length ? ', so this list is not complete' : ''}. It tries again in about 30 minutes. To see everything now, <button className="linklike" onClick={async () => openUrl(linkedInJobsPage(await getMatchProfile()))}>open this search on LinkedIn</button> and press Save jobs.
        </Callout>
      )}

      {filter === 'new' && from === 'posts' ? (
        <>
          <div className="ask stack">
            <p className="small">Many openings are only ever posted, never listed as a job. Open a search, then press <b>Save posts</b> here. Hirivo opens each post, keeps the ones hiring for your roles, and saves the link and who wrote it.</p>
            {role && (
              <div className="row wrap" style={{ gap: 6 }}>
                <button className="btn" onClick={() => openUrl(postsWebSearchUrl(role, false, postsForInterns))}><ExternalLink /> Google, India</button>
                <button className="btn" onClick={() => openUrl(postsWebSearchUrl(role, true, postsForInterns))}><ExternalLink /> Google, worldwide</button>
                <button className="btn" onClick={() => openUrl(linkedInPostSearchUrl(role))}><ExternalLink /> LinkedIn</button>
              </div>
            )}
            <p className="small muted">
              {!settings.groqApiKey ? 'With a Groq key in Settings, Hirivo also looks for posts by itself twice a day.' : postSearch?.error ? `Hirivo’s own search for posts didn’t work: ${postSearch.error}` : postSearch ? `Hirivo also searched by itself ${timeAgo(postSearch.fetchedAt)} and kept ${postSearch.count} ${postSearch.count === 1 ? 'post' : 'posts'}.` : 'Hirivo also looks for posts by itself at the end of each search, twice a day.'}
            </p>
          </div>
          {posts.length > 0 && <div className="list">{posts.map((j) => <MatchRow key={j.id} job={j} settings={settings} goTo={goTo} />)}</div>}
          {companyPosts.length > 0 && (
            <section className="part">
              <div className="part-head"><h2 className="h1">Posted by companies in your matches</h2></div>
              <div className="list">{companyPosts.slice(0, 40).map((p) => <Post key={p.url} post={p} company={p.company} />)}</div>
            </section>
          )}
        </>
      ) : filter === 'companies' ? (
        <>
          <WatchlistPanel watchlist={watchlist} settings={settings} />
          {startups.length > 0 && (
            <section className="part">
              <div className="part-head"><h2 className="h1">Small YC teams that are hiring</h2></div>
              <p className="small muted">They have no public job board, so write to the founders directly.</p>
              <div className="list">
                {startups.slice(0, 30).map((j) => (
                  <div key={j.id} className="list-item">
                    <div className="grow">
                      <div className="h2 truncate">{j.company}</div>
                      <div className="small muted">{[j.title.replace(/^Hiring:\s*/, ''), j.smallTeamReason].filter(Boolean).join(' · ')}</div>
                    </div>
                    <button className="btn sm" onClick={() => openUrl(j.url)}>See roles</button>
                  </div>
                ))}
              </div>
            </section>
          )}
        </>
      ) : (
        <>
          {filter === 'saved' && saved.length > 1 && (
            <AutopilotButton jobs={saved.map((j) => ({ url: j.url, title: j.title, company: j.company }))} settings={settings} goTo={goTo} label={`Let Hirivo handle all ${saved.length}`} className="btn primary block" />
          )}
          {loaded && shown.length === 0 && !covered && !running && filter === 'new' ? null : loaded && shown.length === 0 && running && filter === 'new' && !narrowed && !q ? (
            <SkeletonRows />
          ) : loaded && shown.length === 0 ? (
            <Empty
              icon={<Search />}
              title={filter === 'saved' ? 'Nothing saved' : hasRoles ? (narrowed || q ? 'Nothing here with these filters' : kind ? `No new ${KIND_LABEL[kind].toLowerCase()}` : 'No new matches') : 'What are you looking for?'}
              action={filter !== 'new' ? undefined : !hasRoles ? <button className="btn primary" onClick={() => goTo('setup')}>Finish setup</button> : narrowed || q ? <button className="btn" onClick={clear}>Clear filters</button> : undefined}
            >
              {filter === 'saved' ? 'Tap the bookmark on a match, or save jobs and hiring posts from a page you have open.' : hasRoles ? 'Try more days, all of India, or another role. Hirivo looks again every 2 hours.' : 'Pick a role and Hirivo starts searching.'}
            </Empty>
          ) : (
            <div className="list">{shown.slice(0, limit).map((j) => <MatchRow key={j.id} job={j} settings={settings} goTo={goTo} />)}</div>
          )}
          {shown.length > limit && <button className="btn ghost block" onClick={() => setLimit(limit + 30)}>Show more</button>}
          {filter === 'new' && from === 'other' && unchecked > 0 && <p className="small muted">{unchecked} Internshala {unchecked === 1 ? 'listing is' : 'listings are'} waiting for a check of the company’s hiring record.</p>}
          {filter === 'new' && ((from === 'other' && limited.length > 0) || fakes.length > 0) && (
            <div className="foot">
              {from === 'other' && limited.length > 0 && <button className="linklike small" onClick={() => setShowLimited(!showLimited)} aria-pressed={showLimited}>{showLimited ? 'Hide' : 'Show'} {limited.length} only for people in other countries</button>}
              {fakes.length > 0 && <button className="linklike small" onClick={() => setShowFakes(!showFakes)} aria-pressed={showFakes}>{showFakes ? 'Hide' : 'Show'} {fakes.length} fake or doubtful</button>}
            </div>
          )}
        </>
      )}
    </div>
  );
}

const OPEN_TO: Record<NonNullable<DiscoveredJob['openTo']>, string> = {
  india: '',
  anywhere: 'Remote, open worldwide.',
  unclear: 'Remote. It doesn’t say which countries, so ask before you spend time on it.',
  limited: 'Only for people in',
};

/** One job: what, where, how well it fits and why, and two ways forward. */
export function MatchRow({ job, settings, goTo }: { job: DiscoveredJob; settings: UserSettings; goTo: GoTo }) {
  const saved = job.status === 'saved';
  const [details, setDetails] = useState(false);
  const poster = job.posting?.poster;
  const intern = kindOf(job) === 'internship';
  const row = useRef<HTMLElement>(null);
  const meta = [job.location, job.distanceKm ? `${job.distanceKm} km` : '', job.postedAt ? timeAgo(job.postedAt) : '', isOnLinkedIn(job) ? '' : job.sourceLabel].filter(Boolean).join(' · ');
  const few = quietReason(job);
  const open = OPEN_TO[job.openTo ?? 'india'];
  const team = job.smallTeamReason?.split(' · ') ?? [];
  const facts = [!/\bintern/i.test(job.title) && intern ? 'Internship' : '', job.salary, few, ...(few?.startsWith('Team') ? team.slice(0, -1) : team)].filter(Boolean).slice(0, 4);
  const why = job.matchReasons.filter((r) => !/^(Internship|Posted in|Small team)/.test(r) && r !== job.salary).slice(0, 3 - Math.min(1, facts.length)).join(' · ');
  // Hiring posts stay listed when saved; everything else leaves this list.
  const move = async (to: DiscoveredJob['status'], said: string) => {
    if (to === 'dismissed' || !isLinkedInPost(job.url)) await collapse(row.current);
    await setJobStatus(job.id, to);
    toast(said, () => setJobStatus(job.id, job.status));
  };
  return (
    <article className="match" ref={row}>
      <div className="match-top">
        <Avatar name={job.company || job.title} />
        <div className="grow">
          <h3 className="h2">{job.title}</h3>
          <div className="small muted"><span className="who">{job.company}</span>{meta && ` · ${meta}`}</div>
        </div>
        <Score value={job.score} tone={toneForScore(job.score, { good: 70, ok: 45 })} title="How well it matches your roles and skills, out of 100" />
      </div>
      {facts.length > 0 && <div className="tags">{facts.map((f) => <span key={f} className="tag">{f}</span>)}</div>}
      <div className="lines small">
        {poster && <div><UserRound aria-hidden="true" /><span>{job.posting?.shared ? 'Shared by' : 'Posted by'} <b>{poster.name}</b>{poster.role && <span className="muted"> · {poster.role}</span>}</span></div>}
        <div className="joburl"><Link2 aria-hidden="true" /><Link url={job.url} /></div>
        {why && <div className="why"><Check aria-hidden="true" /><span>{why}</span></div>}
      </div>
      {open && <div className={`small ${job.openTo === 'limited' ? 'warn caution' : 'muted'}`}>{job.openTo === 'limited' ? `${open} ${job.location || 'another country'}.` : open}</div>}
      {job.scamNote && job.scamLevel !== 'clear' && (
        <div className={`small warn ${job.scamLevel}`}><b>{job.scamLevel === 'risk' ? (job.record ? 'Doubtful company.' : 'Likely fake.') : 'Check this one.'}</b> {job.scamNote}</div>
      )}
      <div className="row actions">
        <AutopilotButton jobs={[{ url: job.url, title: job.title, company: job.company }]} settings={settings} goTo={goTo} compact />
        <button className="btn sm ghost" onClick={async () => { if (job.kind !== 'company') await setJobStatus(job.id, 'applying'); await openUrl(job.url); }} title={`Open on ${job.sourceLabel}`}>Open</button>
        <button className="btn sm ghost" aria-expanded={details} onClick={() => setDetails(!details)}>Details <ChevronDown className="chev" /></button>
        <span className="spacer" />
        <button className="btn sm icon ghost" aria-label={saved ? 'Remove from saved' : 'Save'} title={saved ? 'Remove from saved' : 'Save'} onClick={() => move(saved ? 'new' : 'saved', saved ? 'Moved back to New' : `Saved ${job.title}`)}>{saved ? <BookmarkCheck /> : <Bookmark />}</button>
        <button className="btn sm icon ghost" aria-label="Not interested" title="Not interested" onClick={() => move('dismissed', `Hidden: ${job.title}`)}><X /></button>
      </div>
      {details && <LeadDetails job={job} />}
    </article>
  );
}
