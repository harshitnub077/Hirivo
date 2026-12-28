import { useState } from 'react';
import confetti from 'canvas-confetti';
import { Check, ChevronDown, Copy, ExternalLink, ListChecks, Play, RefreshCw, RotateCcw } from 'lucide-react';
import { db, type LinkedInTask, type OutreachRecord, type UserSettings } from '../../db';
import { finishForm, handToAutopilot, watchWork } from '../../services/autopilot/client';
import { setJobStatus } from '../../services/discover';
import { draftFollowupInThread, draftOpenUrl, pollGmailReplies } from '../../services/gmail';
import { dueFollowupStage, FOLLOWUP_DAYS, followupText, gmailComposeUrl, markFollowupSent, openUrl, setOutreachStatus } from '../../services/outreach';
import { NOTE_LIMIT } from '../../services/people/linkedinNote';
import type { Stage, TrackerRow } from '../../services/tracker';
import type { GoTo } from '../App';
import { Avatar, Empty, Segmented, timeAgo, useCopy } from '../ui';

type Filter = 'needs' | 'active' | 'replied' | 'all';
const LABEL: Record<Stage, string> = { 'needs-you': 'Needs you', working: 'Working', replied: 'Replied', applied: 'Applied', contacted: 'Written to', closed: 'Closed' };
const inFilter: Record<Filter, (s: Stage) => boolean> = {
  needs: (s) => s === 'needs-you',
  active: (s) => s === 'working' || s === 'contacted' || s === 'applied',
  replied: (s) => s === 'replied',
  all: () => true,
};

const GROUPS: { title: string; has: (s: Stage) => boolean }[] = [
  { title: 'Needs you', has: inFilter.needs },
  { title: 'Replied', has: inFilter.replied },
  { title: 'In progress', has: inFilter.active },
  { title: 'Closed', has: (s) => s === 'closed' },
];

/** Opens the application with everything filled in again, so only what needs the user is left. */
async function openForm(row: TrackerRow) {
  if (row.auto && row.need?.kind === 'form' && typeof chrome !== 'undefined' && chrome.runtime?.id) return void finishForm(row.auto.id);
  if (row.url) await openUrl(row.url);
}
const onPortal = (row: TrackerRow) => /^Apply (?:on|at)\b/.test(row.auto?.needs || '');

async function gotReply(m: OutreachRecord) {
  const first = (await db.outreach.where('status').equals('REPLIED').count()) === 0;
  await setOutreachStatus(m, 'REPLIED');
  // One small celebration for the first reply, in the theme's own colours; none under reduced motion.
  if (first && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const css = getComputedStyle(document.documentElement);
    const colors = ['--brand', '--brand-strong', '--ink'].map((v) => css.getPropertyValue(v).trim()).filter(Boolean);
    confetti({ particleCount: 70, spread: 70, origin: { y: 0.7 }, colors, disableForReducedMotion: true });
  }
}

/** One company: its state, the one next action, and everything that happened behind a click. */
export function TrackerItem({ row, settings }: { row: TrackerRow; settings: UserSettings }) {
  const [open, setOpen] = useState(false);
  const [copied, copy] = useCopy();
  const need = row.need;

  const followUp = async (m: OutreachRecord) => {
    const stage = dueFollowupStage(m);
    if (stage === 0) return;
    const { subject, body } = followupText(m, stage, settings.userFullName);
    const note = body.split('\n\n---\n')[0];
    if (m.channel === 'linkedin' || !m.recipientEmail) {
      copy(m.id, note);
      const profile = m.jobId.replace(/^network:/, '');
      if (/^https:\/\/[a-z]*\.?linkedin\.com\//.test(profile) && profile !== m.jobId) await openUrl(profile);
    }
    else if (settings.gmail && !settings.gmail.needsReconnect && m.gmailThreadId) {
      try {
        // In the same thread, so the recipient sees it under the original email.
        const d = await draftFollowupInThread(m, note);
        await openUrl(draftOpenUrl(settings.gmail.email, d.messageId));
      } catch {
        await openUrl(gmailComposeUrl(m.recipientEmail, subject, body));
      }
    } else await openUrl(gmailComposeUrl(m.recipientEmail, subject, body));
    await markFollowupSent(m, stage);
  };

  const action =
    need?.kind === 'form' ? (
      <button className="btn sm strong" onClick={() => openForm(row)}>{row.auto?.ready ? 'Review' : onPortal(row) ? 'Apply' : 'Finish'}</button>
    ) : need?.kind === 'followup' ? (
      <button className="btn sm strong" onClick={() => followUp(need.message)}>{copied === need.message.id ? 'Copied' : need.message.channel === 'linkedin' ? 'Copy it' : 'Follow up'}</button>
    ) : need?.kind === 'note' ? (
      <button className="btn sm strong" onClick={() => setOpen(true)}>See note</button>
    ) : need?.kind === 'submit' ? (
      <button className="btn sm strong" onClick={() => setJobStatus(row.opened!.id, 'applied')}><Check /> I did</button>
    ) : row.auto?.status === 'working' && row.auto.watchTab !== undefined ? (
      <button className="btn sm" onClick={() => watchWork(row.auto!.watchTab!)}>Watch</button>
    ) : null;

  return (
    <article className="track">
      <div className="row">
        <button type="button" className="track-main" aria-expanded={open} onClick={() => setOpen(!open)}>
          <Avatar name={row.company || row.title}><i className={`stage ${row.stage}`} /></Avatar>
          <span className="grow">
            <span className="h2 truncate">{row.company || 'Company'} <span className="muted">{row.title}</span></span>
            <span className={`small muted ${need ? 'two-lines' : 'truncate'}`}><span className="sr">{LABEL[row.stage]}. </span>{need?.text || row.summary} · {timeAgo(row.at)}</span>
          </span>
          {!action && <ChevronDown className="chev" />}
        </button>
        {action}
      </div>

      {open && (
        <div className="track-body fade-in">
          {row.messages.map((m) => {
            const stage = dueFollowupStage(m);
            const done = m.followupsDone ?? 0;
            const over = m.status === 'REPLIED' || m.status === 'CLOSED';
            return (
              <div key={m.id} className="stack" style={{ gap: 6 }}>
                <div className="row between">
                  <span className="small truncate"><b>{m.recipientName}</b> <span className="muted">{m.channel === 'linkedin' ? 'on LinkedIn' : m.recipientEmail}</span></span>
                  {over ? <span className={`small ${m.status === 'REPLIED' ? 'good' : 'muted'}`}>{m.status === 'REPLIED' ? 'Replied' : 'Closed'}</span> : (
                    <span className="row" style={{ gap: 2 }}>
                      <button className="btn sm ghost" onClick={() => gotReply(m)}>They replied</button>
                      <button className="btn sm ghost" onClick={() => setOutreachStatus(m, 'CLOSED')}>Close</button>
                    </span>
                  )}
                </div>
                {!over && (
                  <div className="timeline">
                    <span className="done">Sent</span>
                    <span className={done >= 1 ? 'done' : stage === 1 ? 'due' : ''}>Day {FOLLOWUP_DAYS[0]}</span>
                    <span className={done >= 2 ? 'done' : stage === 2 ? 'due' : ''}>Day {FOLLOWUP_DAYS[1]}</span>
                  </div>
                )}
              </div>
            );
          })}

          {row.notes.map((t) => <NoteCard key={t.id} task={t} />)}

          {row.auto && row.auto.steps.length > 0 && (
            <details>
              <summary className="small muted">What Hirivo did</summary>
              <ul className="checklist log">
                {row.auto.steps.map((s, i) => (
                  <li key={i} className={s.tone}><span className="grow">{s.text}</span><span className="small muted num">{new Date(s.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span></li>
                ))}
              </ul>
            </details>
          )}

          <div className="row wrap" style={{ gap: 6 }}>
            {row.url && <button className="btn sm" onClick={() => openUrl(row.url!)}><ExternalLink /> Open job</button>}
            {row.auto && (row.auto.status === 'skipped' || row.auto.status === 'failed') && (
              <button className="btn sm" onClick={() => handToAutopilot([{ url: row.auto!.url, title: row.title, company: row.company }], { force: row.auto!.status === 'skipped' })}>
                {row.auto.status === 'skipped' ? <><Play /> Run anyway</> : <><RotateCcw /> Try again</>}
              </button>
            )}
            {need?.kind === 'form' && row.auto && (
              <button className="btn sm ghost" onClick={() => db.autopilot.update(row.auto!.id, { status: 'done', applied: true, needs: undefined, updatedAt: Date.now() })}><Check /> I applied</button>
            )}
            {row.auto && row.auto.status !== 'working' && !row.messages.length && !row.applied && <button className="btn sm ghost" onClick={() => db.autopilot.delete(row.auto!.id)}>Remove</button>}
          </div>
        </div>
      )}
    </article>
  );
}

/** A LinkedIn note Hirivo wrote. Copy, open the profile, Connect → Add a note → paste → Send. */
function NoteCard({ task }: { task: LinkedInTask }) {
  const [copied, setCopied] = useState(false);
  const done = (status: LinkedInTask['status']) => db.linkedinTasks.update(task.id, { status, doneAt: Date.now() });
  const sent = async () => {
    await done('sent');
    const auto = await db.autopilot.get(task.jobId);
    if (auto?.needs === 'Send the LinkedIn note') await db.autopilot.update(auto.id, { status: 'done', needs: undefined, updatedAt: Date.now() });
  };
  return (
    <div className="note stack">
      <div className="small"><b>LinkedIn note to {task.name}</b>{task.role && <span className="muted"> · {task.role}</span>}</div>
      <textarea rows={3} defaultValue={task.note} maxLength={NOTE_LIMIT} aria-label={`Note to ${task.name}`} onBlur={(e) => e.target.value !== task.note && db.linkedinTasks.update(task.id, { note: e.target.value })} />
      <div className="row wrap" style={{ gap: 6 }}>
        <button
          className="btn sm"
          onClick={async () => {
            await navigator.clipboard.writeText((await db.linkedinTasks.get(task.id))?.note ?? task.note).catch(() => undefined);
            setCopied(true);
            await openUrl(task.profileUrl);
          }}
        >
          {copied ? <Check /> : <Copy />} {copied ? 'Copied, profile open' : 'Copy and open profile'}
        </button>
        <button className="btn sm ghost" onClick={sent}>I sent it</button>
        <button className="btn sm ghost" onClick={() => done('skipped')}>Skip</button>
      </div>
      {copied && <p className="small muted">On LinkedIn: Connect → Add a note → paste → Send. Free accounts get about 5 notes a month; after that, connect without one.</p>}
    </div>
  );
}

export function TrackerView({ rows, settings, goTo }: { rows: TrackerRow[]; settings: UserSettings; goTo: GoTo }) {
  const count = (f: Filter) => rows.filter((r) => inFilter[f](r.stage)).length;
  const [filter, setFilter] = useState<Filter>(() => (count('needs') ? 'needs' : 'all'));
  const [checking, setChecking] = useState(false);
  const [checked, setChecked] = useState<string | null>(null);
  const [limit, setLimit] = useState(40);
  const shown = rows.filter((r) => inFilter[filter](r.stage));

  // The whole list reads in the order it matters: what waits for the user comes first.
  const listed = shown.slice(0, limit);
  const groups = GROUPS.map((g) => ({ ...g, items: filter === 'all' ? listed.filter((r) => g.has(r.stage)) : g === GROUPS[0] ? listed : [] })).filter((g) => g.items.length);

  const checkReplies = async () => {
    setChecking(true);
    try {
      const n = (await pollGmailReplies()).length;
      setChecked(n ? `${n} new` : 'None new');
    } catch {
      setChecked('Check failed');
    } finally {
      setChecking(false);
    }
  };

  if (!rows.length)
    return (
      <div className="view">
        <Empty icon={<ListChecks />} title="Nobody contacted yet" action={<button className="btn primary" onClick={() => goTo('matches')}>See your matches</button>}>
          Every company you write or apply to shows up here, with what to do next.
        </Empty>
      </div>
    );

  return (
    <div className="view">
      <div className="view-head">
        <h1 className="title">Tracker</h1>
        {settings.gmail && !settings.gmail.needsReconnect && (
          <button className="btn sm ghost" onClick={checkReplies} disabled={checking}><RefreshCw className={checking ? 'spin' : ''} /> {checked || 'Check replies'}</button>
        )}
      </div>
      <Segmented<Filter>
        label="Show"
        value={filter}
        onChange={setFilter}
        options={[
          { value: 'needs', label: 'Needs you', n: count('needs') },
          { value: 'active', label: 'Active', n: count('active') },
          { value: 'replied', label: 'Replied', n: count('replied') },
          { value: 'all', label: 'All' },
        ]}
      />
      {shown.length ? (
        groups.map(({ title, items }) => (
          <section className="part" key={title}>
            {filter === 'all' && <div className="part-head"><h2 className="h1">{title} <span className="n">{items.length}</span></h2></div>}
            <div className="list">{items.map((r) => <TrackerItem key={r.key} row={r} settings={settings} />)}</div>
          </section>
        ))
      ) : (
        <p className="quiet">{filter === 'needs' ? 'Nothing needs you. Hirivo has it.' : filter === 'replied' ? 'No replies yet. Hirivo reminds you to follow up on day 4 and day 9.' : 'Nothing in progress.'}</p>
      )}
      {shown.length > limit && <button className="btn ghost block" onClick={() => setLimit(limit + 40)}>Show more</button>}
    </div>
  );
}
