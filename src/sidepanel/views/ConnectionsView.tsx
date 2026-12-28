import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Briefcase, Check, ChevronDown, Copy, ExternalLink, Mail, RefreshCw, ScanSearch, Send, Upload } from 'lucide-react';
import { db, type ResumeFact, type UserSettings } from '../../db';
import { patchSettings } from '../../db/settings';
import { MY_CONNECTIONS_PAGE, connectionsPageKind, myConnectionsSearchUrl, parseOwnConnections } from '../../services/contacts/ownConnections';
import { addFromPage, article, DOWNLOAD_PAGE, handledPeople, markMessaged, profileKey, fullDescription, rankNetwork, readConnectionsFile, saveConnections, sentToday, skipPerson, wantedPhrase, withoutJob, type NetworkGroup, type NetworkPerson } from '../../services/network';
import { EMAIL_SOURCE, findWorkEmail, isEmail, openInGmail, sendNow, setEmail } from '../../services/networkEmail';
import { callCompany, callName, connectedSince, matchFor, setAttached, versionsFor, writeFresh, type Length } from '../../services/networkMessages';
import { openUrl } from '../../services/outreach';
import type { GoTo } from '../App';
import { grabActivePageHtml } from '../page';
import { Avatar, Callout, Field, Segmented } from '../ui';

type Filter = 'all' | 'openings' | 'email' | NetworkGroup;
type Notice = { tone: 'ok' | 'caution'; text: string };
const LABEL: Record<Filter, string> = { all: 'All', openings: 'Has an opening', email: 'Has an email', founder: 'Founders', recruiter: 'HR and recruiters', manager: 'Managers', insider: 'Can refer me' };
const matches: Record<Filter, (p: NetworkPerson) => boolean> = {
  all: () => true,
  openings: (p) => !!p.opening,
  email: (p) => !!p.person.email,
  founder: (p) => p.group === 'founder',
  recruiter: (p) => p.group === 'recruiter',
  manager: (p) => p.group === 'manager',
  insider: (p) => p.group === 'insider',
};
/** Many near-identical messages in a day is what gets LinkedIn accounts restricted. */
const A_DAY = 20;

/** Reads the LinkedIn page the user has open: their connections list, a search of it, or a profile. */
async function readOpenPage(): Promise<Notice & { read: number }> {
  const page = await grabActivePageHtml();
  if (!connectionsPageKind(page.url)) throw new Error('Open your LinkedIn connections, or one person’s profile, in this window first.');
  const found = parseOwnConnections(new DOMParser().parseFromString(page.html, 'text/html'), page.url);
  if (!found.length) throw new Error('No connections found on this page. Scroll so they load, then press it again.');
  const { read, withJob } = await addFromPage(found);
  return { tone: 'ok', read, text: `Read ${read === 1 ? found[0].name : `${read} people`} from this page${read === 1 ? '' : `, ${withJob} with their job`}.` };
}

function UploadFile({ label, primary, onDone }: { label: string; primary?: boolean; onDone: (m: { tone: 'ok' | 'caution'; text: string }) => void }) {
  const read = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const n = await saveConnections(readConnectionsFile(file.name, new Uint8Array(await file.arrayBuffer())));
      onDone({ tone: 'ok', text: `Read ${n.toLocaleString('en-IN')} connections. The file stays on this computer.` });
    } catch (err: any) {
      onDone({ tone: 'caution', text: err.message });
    }
  };
  return (
    <label className={`btn${primary ? ' primary' : ' sm ghost'} filebtn`}>
      <Upload /> {label}
      <input type="file" accept=".csv,.zip" onChange={read} className="sr" />
    </label>
  );
}

/** LinkedIn's file stopped saying where people work, so this fills it in from pages the user opens. */
function FillJobs({ missing, wanted, open, onDone }: { missing: number; wanted: string; open: boolean; onDone: (m: Notice) => void }) {
  const [busy, setBusy] = useState(false);
  const field = wanted.replace(/\bintern(?:ship)?\b/i, '').trim();
  const searches = ['founder', 'recruiter', ...(field ? [field] : [])];
  return (
    <details className="note" open={open || undefined}>
      <summary><ScanSearch size={14} aria-hidden="true" /> <span className="grow">{missing ? missing === 1 ? '1 connection has no job listed' : `${missing.toLocaleString('en-IN')} connections have no job listed` : 'Add people from LinkedIn'}</span></summary>
      <div className="stack">
        {missing > 0 && <p className="small muted">Since 20 December 2026, LinkedIn's file has only names, profile links and dates. Hirivo can read the jobs from a page you open.</p>}
        <ol className="setup-steps">
          <li>
            Search your connections for{' '}
            {searches.map((k, i) => <span key={k}>{i > 0 && (i === searches.length - 1 ? ' or ' : ', ')}<button className="linklike" onClick={() => openUrl(myConnectionsSearchUrl(k))}>{k}</button></span>)}, or open <button className="linklike" onClick={() => openUrl(MY_CONNECTIONS_PAGE)}>the whole list</button>.
          </li>
          <li>Scroll until the people you want have loaded.</li>
          <li>Press <b>Read this page</b>. Do the same for each page of results.</li>
        </ol>
        <button
          className="btn sm primary"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            onDone(await readOpenPage().catch((err) => ({ tone: 'caution' as const, text: err.message })));
            setBusy(false);
          }}
        >
          {busy ? <RefreshCw className="spin" /> : <ScanSearch />} Read this page
        </button>
      </div>
    </details>
  );
}

/** Who do I already know that could hire me, and what do I say to them? */
export function ConnectionsView({ settings, facts, goTo }: { settings: UserSettings; facts: ResumeFact[]; goTo: GoTo }) {
  const data = useLiveQuery(async () => ({
    people: await db.connections.toArray(),
    openings: (await db.discovered.where('status').anyOf('new', 'saved', 'applying', 'applied').toArray()).filter((j) => j.kind !== 'company'),
    handled: await handledPeople(),
    today: await sentToday(),
    resume: (await db.resumeFiles.get('primary'))?.name,
  }), []);
  const [filter, setFilter] = useState<Filter>('all');
  const [typed, setTyped] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [limit, setLimit] = useState(30);
  const [message, setMessage] = useState<Notice | null>(null);
  const wanted = settings.chosenRoles?.[0] || settings.targetRoles?.[0] || '';
  const ranked = useMemo(() => (data ? rankNetwork(data.people, data.openings, wanted, data.handled) : []), [data, wanted]);
  if (!data) return null;
  const missing = withoutJob(data.people);

  if (!data.people.length)
    return (
      <div className="view">
        <h1 className="title">Connections</h1>
        <p className="lede">Hirivo finds the founders, HR and managers you already know, and writes each one a message about the job at their company.</p>
        {message && <Callout tone={message.tone}>{message.text}</Callout>}
        <ol className="setup-steps">
          <li>Open <a href={DOWNLOAD_PAGE} onClick={(e) => (e.preventDefault(), openUrl(DOWNLOAD_PAGE))}>LinkedIn's download page</a> and tick <b>Connections</b>. Tick <b>Messages</b> too, and Hirivo knows who you've talked to. It reads only the dates.</li>
          <li>Press <b>Request archive</b>. LinkedIn emails you a link, often within minutes.</li>
          <li>Download the file and upload it here. The zip is fine.</li>
        </ol>
        <UploadFile primary label="Upload the file" onDone={setMessage} />
        <p className="small muted">If you downloaded this file before 20 December 2026, use that one: it also says where people work.</p>
        <FillJobs missing={0} wanted={wanted} open={false} onDone={setMessage} />
        <p className="small muted">The file stays on this computer.</p>
      </div>
    );

  const q = typed.trim().toLowerCase();
  const shown = ranked.filter((p) => matches[filter](p) && (!q || `${p.person.fullName} ${p.person.company} ${p.person.position}`.toLowerCase().includes(q)));
  const filters = (Object.keys(LABEL) as Filter[]).map((f) => ({ f, n: ranked.filter(matches[f]).length })).filter(({ f, n }) => f === 'all' || n > 0);
  // Moving on opens the next person, so a list can be worked through without going back to it.
  const next = (p: NetworkPerson, notice: Notice | null = null) => {
    setMessage(notice);
    setOpen(shown[shown.findIndex((x) => x.key === p.key) + 1]?.key ?? null);
  };

  return (
    <div className="view">
      <div className="view-head">
        <div className="grow">
          <h1 className="title">Connections</h1>
          <div className="small muted">{ranked.length} of your {data.people.length.toLocaleString('en-IN')} could help you get {wanted ? `${article(wantedPhrase(settings))} ${wantedPhrase(settings)}` : 'hired'}</div>
        </div>
        <UploadFile label="Update" onDone={setMessage} />
      </div>
      {message && <div role="status"><Callout tone={message.tone}>{message.text}</Callout></div>}
      {!wanted && <Callout tone="caution">Set the role you want first, so the messages can name it. <button className="linklike" onClick={() => goTo('matches')}>Set it in Matches</button></Callout>}
      {data.today >= A_DAY && <Callout tone="caution">You've messaged {data.today} people on LinkedIn today. Carry on tomorrow: a burst of similar messages can get an account restricted.</Callout>}
      <FillJobs missing={missing} wanted={wanted} open={missing > 0 && ranked.length === 0} onDone={setMessage} />

      {ranked.length > 0 && (
        <>
          <input type="search" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Name, company or role" aria-label="Search your connections" />
          <div className="chips" role="group" aria-label="Show">
            {filters.map(({ f, n }) => (
              <button key={f} type="button" className={`chip${filter === f ? ' on' : ''}`} aria-pressed={filter === f} onClick={(e) => (setFilter(f), e.currentTarget.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' }))}>{LABEL[f]} <span className="n">{n}</span></button>
            ))}
          </div>
        </>
      )}

      {shown.length ? (
        <div className="list">
          {shown.slice(0, limit).map((p) => (
            <Person key={p.key} p={p} open={open === p.key} onToggle={() => setOpen(open === p.key ? null : p.key)} onNext={(n) => next(p, n)} settings={settings} facts={facts} resume={data.resume} goTo={goTo} />
          ))}
        </div>
      ) : (
        (missing < data.people.length || ranked.length > 0) && <p className="quiet">{q || filter !== 'all' ? 'Nobody here fits that.' : 'None of the connections Hirivo knows the job of hire for this role or work where there is an opening. It checks again after every search.'}</p>
      )}
      {shown.length > limit && <button className="btn ghost block" onClick={() => setLimit(limit + 30)}>Show more</button>}
    </div>
  );
}

type PersonProps = { p: NetworkPerson; onNext: (n?: Notice) => void; settings: UserSettings; facts: ResumeFact[]; resume?: string; goTo: GoTo };

function Person({ open, onToggle, ...rest }: PersonProps & { open: boolean; onToggle: () => void }) {
  const { person, role, opening } = rest.p;
  return (
    <article className="track">
      <button type="button" className="track-main" aria-expanded={open} onClick={onToggle}>
        <Avatar person name={person.fullName} />
        <span className="grow">
          <span className="h2 truncate">{person.fullName}</span>
          <span className="small muted truncate">{[role, callCompany(person.company)].filter(Boolean).join(' · ')}</span>
          {opening && <span className="small good truncate hiring"><Briefcase aria-hidden="true" /> {opening.status === 'applied' ? 'You applied' : 'Hiring'}: {opening.title}</span>}
        </span>
        {person.email && <Mail size={14} className="muted" aria-label="Has an email" />}
        <ChevronDown className="chev" />
      </button>
      {open && <Write key={profileKey(person)} {...rest} />}
    </article>
  );
}

/** Pick what to ask, adjust the words, and send it on LinkedIn or from Gmail. */
function Write({ p: listed, onNext, settings, facts, resume, goTo }: PersonProps) {
  const { person } = listed;
  const jobs = listed.openings ?? (listed.opening ? [listed.opening] : []);
  const [jobId, setJobId] = useState(listed.opening?.id);
  const picked = jobs.find((j) => j.id === jobId) ?? listed.opening;
  // What the job asks for is in its full description, which most sites leave out of their lists.
  const description = useLiveQuery(async () => (picked ? (await fullDescription(picked)) ?? '' : ''), [picked?.id]);
  const p = useMemo(() => {
    const opening = picked && description ? { ...picked, posting: { readAt: 0, ...picked.posting, description } } : picked;
    return { ...listed, opening };
  }, [listed, picked, description]);
  const { opening } = p;
  const length: Length = settings.messageLength ?? 'standard';
  const gmail = settings.gmail && !settings.gmail.needsReconnect ? settings.gmail : undefined;
  const [channel, setChannel] = useState<'text' | 'email'>(gmail && person.email ? 'email' : 'text');
  const [chosen, setChosen] = useState(0);
  const [attach, setAttach] = useState(true);
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [to, setTo] = useState(person.email);
  const [busy, setBusy] = useState<'ai' | 'find' | 'send' | 'open' | null>(null);
  const [opened, setOpened] = useState<{ draftId?: string; threadId?: string } | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  useEffect(() => setTo(person.email), [person.email]);

  const attached = !!gmail && !!resume && attach;
  const versions = useMemo(() => versionsFor(p, settings, facts, { attached, length }), [p, settings, facts, attached, length]);
  const match = useMemo(() => (opening ? matchFor(p, settings, facts) : undefined), [p, opening, settings, facts]);
  const v = versions[chosen] ?? versions[0];
  const key = `${channel}:${length}:${opening?.id ?? ''}:${v.id}`;
  const body = edits[key] ?? v[channel];
  const subject = edits[`subject:${v.id}`] ?? v.subject;
  const edit = (k: string, value: string) => setEdits((e) => ({ ...e, [k]: value }));
  const name = callName(person.fullName) || person.fullName;
  const hasKey = Boolean(settings.groqApiKey || settings.geminiApiKey || settings.openrouterApiKey);
  const since = connectedSince(person.connectedOn);
  const known = [since && `Connected ${since.month}`, person.lastTalked && `last wrote ${new Date(person.lastTalked).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}`].filter(Boolean).join(', ');
  const profile = person.url || myConnectionsSearchUrl(person.fullName);

  const run = async (kind: NonNullable<typeof busy>, work: () => Promise<void>) => {
    setBusy(kind);
    setNotice(null);
    await work().catch((err) => setNotice({ tone: 'caution', text: err.message }));
    setBusy(null);
  };
  const saveAddress = async () => {
    if (isEmail(to) && to.trim().toLowerCase() !== person.email) await setEmail(person, to, 'typed');
  };
  const mail = { to, subject, body, attach: attached };
  const sent = async (ids: { draftId?: string; threadId?: string }) => {
    await markMessaged(p, body, settings, { to: to.trim(), subject, ...ids });
    onNext({ tone: 'ok', text: `Email to ${name} saved in Tracker. Hirivo will remind you to follow up in 4 days.` });
  };

  return (
    <div className="track-body fade-in">
      {(person.headline || known) && <p className="small muted">{[person.headline && `“${person.headline}”`, known && `${known}.`].filter(Boolean).join(' ')}</p>}
      {opening && match && (
        <div className="need">
          <div className="row between">
            {jobs.length > 1 ? (
              <select value={opening.id} aria-label="Which job" onChange={(e) => setJobId(e.target.value)}>{jobs.map((j) => <option key={j.id} value={j.id}>{j.title}{j.status === 'applied' ? ' (applied)' : ''}</option>)}</select>
            ) : (
              <span className="h2">{opening.title}</span>
            )}
            <button className="linklike small" onClick={() => openUrl(opening.url)}>See the job</button>
          </div>
          <dl>
            {(match.asksFor || match.skills.length > 0) && <div><dt>They need</dt><dd>{match.asksFor ? match.asksFor[0].toUpperCase() + match.asksFor.slice(1) : match.skills.join(', ')}</dd></div>}
            {match.facts[0] ? <div><dt>You have</dt><dd>{match.facts[0]}</dd></div> : match.skills.length > 0 && match.asksFor ? <div><dt>You have</dt><dd>{match.skills.join(', ')}</dd></div> : null}
          </dl>
          {description === undefined ? <p className="small muted">Reading the job…</p> : !match.facts.length && !match.skills.length && <p className="small muted">{match.asksFor ? 'Nothing in your resume answers this, so the message makes no claim about it. Add a line of your own if you have done something close.' : 'This listing doesn’t say what they need. Open the job and add a line about it.'}</p>}
        </div>
      )}
      <Segmented label="Send by" value={channel} onChange={(c) => (setChannel(c), setOpened(null), setNotice(null))} options={[{ value: 'text', label: 'LinkedIn' }, { value: 'email', label: 'Email' }]} />
      <div className="grid-2">
        <Field label="What to say">
          <select value={v.id} onChange={(e) => setChosen(versions.findIndex((x) => x.id === e.target.value))}>{versions.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</select>
        </Field>
        <Field label="Length">
          <select value={length} onChange={(e) => patchSettings({ messageLength: e.target.value as Length })}>
            <option value="standard">Medium</option>
            <option value="brief">Short</option>
          </select>
        </Field>
      </div>

      {channel === 'email' && (
        <>
          <Field label="To" hint={person.email && to.trim().toLowerCase() === person.email && person.emailFrom ? EMAIL_SOURCE[person.emailFrom] : undefined}>
            <input type="email" value={to} onChange={(e) => setTo(e.target.value)} onBlur={saveAddress} placeholder={`${name}’s email`} />
          </Field>
          {!person.email && (
            <div className="stack">
              <div className="row wrap" style={{ gap: 6 }}>
                <button className="btn sm" disabled={!!busy} onClick={() => run('find', async () => void (await findWorkEmail(p, wantedPhrase(settings))))}>{busy === 'find' ? <RefreshCw className="spin" /> : <ScanSearch />} Find work email</button>
                {person.url && <button className="btn sm ghost" onClick={() => openUrl(`${profileKey(person)}/overlay/contact-info/`)}><ExternalLink /> Contact info</button>}
                <button className="btn sm ghost" disabled={!!busy} onClick={() => run('find', async () => setNotice(await readOpenPage()))}>Read this page</button>
              </div>
              <p className="small muted">Their contact info on LinkedIn may show an address. Open it, then press Read this page.</p>
            </div>
          )}
          <Field label="Subject"><input value={subject} onChange={(e) => edit(`subject:${v.id}`, e.target.value)} /></Field>
        </>
      )}

      <textarea className="grows" rows={10} value={body} onChange={(e) => edit(key, e.target.value)} aria-label={`${channel === 'email' ? 'Email' : 'Message'} to ${person.fullName}`} />
      <div className="row between small muted">
        <span className="num">{body.split(/\s+/).filter(Boolean).length} words</span>
        <span className="row" style={{ gap: 12 }}>
          {edits[key] !== undefined && <button className="linklike small" onClick={() => setEdits(({ [key]: _, ...others }) => others)}>Undo changes</button>}
          {hasKey && <button className="linklike small" disabled={!!busy} onClick={() => run('ai', async () => edit(key, await writeFresh(p, v, channel, settings, facts, length)))}>{busy === 'ai' ? 'Writing…' : 'Rewrite with AI'}</button>}
        </span>
      </div>
      {channel === 'email' && gmail && resume && (
        <label className="row small" style={{ gap: 8 }}>
          <input
            type="checkbox"
            checked={attach}
            onChange={(e) => {
              const on = e.target.checked;
              setAttach(on);
              // Words the user changed stay; only the line about the resume follows the tick.
              setEdits((all) => Object.fromEntries(Object.entries(all).map(([k, t]) => [k, k.startsWith('email:') ? setAttached(t, on) : t])));
            }}
          />
          <span className="truncate">Attach {resume}</span>
        </label>
      )}
      {notice && <div role="status"><Callout tone={notice.tone}>{notice.text}</Callout></div>}

      {channel === 'text' ? (
        <div className="row wrap" style={{ gap: 6 }}>
          <button
            className={`btn sm${opened ? '' : ' primary'}`}
            onClick={async () => {
              await navigator.clipboard.writeText(body).catch(() => undefined);
              setOpened({});
              await openUrl(profile);
            }}
          >
            {opened ? <Check /> : <Copy />} {opened ? 'Copied, profile open' : 'Copy and open profile'}
          </button>
          {opened && <button className="btn sm primary" onClick={async () => (onNext(), await markMessaged(p, body, settings))}>I sent it</button>}
          <span className="spacer" />
          <button className="btn sm ghost" onClick={async () => (onNext(), await skipPerson(p, settings))}>Skip</button>
        </div>
      ) : (
        <div className="row wrap" style={{ gap: 6 }}>
          {gmail && !opened && <button className="btn sm primary" disabled={!!busy || !isEmail(to)} onClick={() => run('send', async () => {
            await saveAddress();
            const ids = await sendNow(mail);
            setOpened(ids); // it has gone: never offer Send again, even if saving it fails
            await sent(ids);
          })}>{busy === 'send' ? <RefreshCw className="spin" /> : <Send />} Send from Gmail</button>}
          <button className={`btn sm${gmail || opened ? '' : ' primary'}`} disabled={!!busy || !isEmail(to)} onClick={() => run('open', async () => (await saveAddress(), setOpened(await openInGmail(mail))))}>{busy === 'open' ? <RefreshCw className="spin" /> : <Mail />} Open in Gmail</button>
          {opened && <button className="btn sm primary" disabled={!!busy} onClick={() => run('open', () => sent(opened))}>I sent it</button>}
          <span className="spacer" />
          <button className="btn sm ghost" onClick={async () => (onNext(), await skipPerson(p, settings))}>Skip</button>
        </div>
      )}
      <p className="small muted">
        {channel === 'text' ? (
          opened ? 'Check that they still work there, then Message → paste → Send.' : 'Read it before you send it. People change jobs, so check their profile.'
        ) : gmail ? (
          <>Sends from <b>{gmail.email}</b> when you press Send.</>
        ) : (
          <>Opens in Gmail with everything filled in. <button className="linklike" onClick={() => goTo('settings', 'gmail')}>{settings.gmail ? 'Reconnect Gmail' : 'Connect Gmail'}</button> to send from here with your resume attached.</>
        )}
      </p>
    </div>
  );
}
