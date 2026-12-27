import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BadgeCheck, ChevronLeft, FileText, Gauge, ListChecks, MessageSquareText, RefreshCw, ShieldCheck, Users } from 'lucide-react';
import type { JobSnapshot, ResumeFact, ResumeRecord, UserSettings, VoiceProfile } from '../../db';
import { daysSince } from '../../services/atsFeeds';
import { runJobChecks } from '../../services/jobChecks';
import { realVerdict, safetyVerdict } from '../../services/verdicts';
import type { GoTo } from '../App';
import { Avatar, Callout, CountUp, loadSession, Pill, saveSession, toneForScore } from '../ui';
import { AnswerPanel } from './AnswerPanel';
import { AutopilotButton } from './AutopilotViews';
import { EvidencePanel } from './EvidencePanel';
import { PeoplePanel } from './PeoplePanel';
import { ResumePanel } from './ResumePanel';
import { WritePanel } from './WritePanel';

export interface Recipient {
  name: string;
  role: string;
  email: string;
  contactType: 'WARM_CONNECTION' | 'ALUMNI' | 'COLD_HIRING_MGR';
}
const NOBODY: Recipient = { name: '', role: '', email: '', contactType: 'COLD_HIRING_MGR' };

interface Props {
  job: JobSnapshot;
  onReread?: () => void; // set when this job's page is the one open
  scanning: boolean;
  onUpdateJob: (job: JobSnapshot) => Promise<void>;
  settings: UserSettings;
  resume: ResumeRecord | null;
  facts: ResumeFact[];
  voiceProfile?: VoiceProfile;
  goTo: GoTo;
}

/** Should I, and who do I write to? The verdict, then the people, then everything else folded away. */
export function JobView({ job, onReread, scanning, onUpdateJob, settings, resume, facts, voiceProfile, goTo }: Props) {
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [writing, setWriting] = useState(false);
  const [recipient, setRecipientState] = useState<Recipient>(() => loadSession<Recipient>(`recipient:${job.id}`) || NOBODY);
  const why = useRef<HTMLDetailsElement>(null);
  const setRecipient = (r: Recipient) => {
    setRecipientState(r);
    saveSession(`recipient:${job.id}`, r);
  };

  const hasKey = Boolean(settings.groqApiKey || settings.geminiApiKey || settings.openrouterApiKey);
  const hasResume = facts.length > 0 || !!resume;
  const checked = job.analyzedAt > 0;

  const runChecks = useCallback(async () => {
    setChecking(true);
    setError(null);
    try {
      const { job: done, fitError } = await runJobChecks(job, { resume, facts, settings });
      if (fitError) setError(`The fit check didn't finish: ${fitError}`);
      await onUpdateJob(done);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setChecking(false);
    }
  }, [job, resume, facts, settings, onUpdateJob]);

  // Opening an unchecked job checks it: that is what "Check it" asked for. Once per reading.
  const started = useRef('');
  useEffect(() => {
    const reading = `${job.id}|${job.companyDomain}`;
    if (checked || started.current === reading) return;
    started.current = reading;
    runChecks();
  }, [checked, job.id, job.companyDomain, runChecks]);

  const showWhy = () => {
    if (!why.current) return;
    why.current.open = true;
    why.current.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  };

  if (writing)
    return (
      <div className="view">
        <button className="back" onClick={() => setWriting(false)}><ChevronLeft /> {job.company || 'Back'}</button>
        <h1 className="title">{recipient.name ? `Write to ${recipient.name}` : 'Write an email'}</h1>
        <WritePanel job={job} facts={facts} voiceProfile={voiceProfile} settings={settings} hasKey={hasKey} recipient={recipient} onRecipientChange={setRecipient} goTo={goTo} />
      </div>
    );

  const real = realVerdict(job);
  const safety = safetyVerdict(job);
  const age = daysSince(job.atsPublishedAt);
  const meta = [job.company || 'Unknown company', job.location, age !== undefined ? `open ${age}\u00a0d` : job.postedDate].filter(Boolean).join(' · ');

  return (
    <div className="view">
      <button className="back" onClick={() => goTo('home')}><ChevronLeft /> Home</button>
      <div className="view-head job-head">
        <Avatar name={job.company || job.title} />
        <div className="grow">
          <h1 className="title">{job.title}</h1>
          <div className="small muted">{meta}</div>
        </div>
        {onReread && <button className="btn icon sm ghost" aria-label="Read the page again" title="Read the page again" onClick={onReread} disabled={scanning}><RefreshCw className={scanning ? 'spin' : ''} /></button>}
      </div>

      <div className={`verdict-strip three${checked ? ' ready' : ''}${checking ? ' loading' : ''}`} key={job.analyzedAt} aria-busy={checking}>
        <Pill tone={safety.tone} onClick={showWhy} title="Company and scam checks"><small><ShieldCheck /> Safe?</small><b>{safety.label}</b></Pill>
        <Pill tone={real.tone} onClick={showWhy} title="Is it still open on the company's own board?"><small><BadgeCheck /> Open?</small><b>{real.label}</b></Pill>
        <Pill tone={toneForScore(job.fitScore, { good: 80, ok: 55 })} onClick={showWhy} title="How well your resume matches"><small><Gauge /> Your fit</small><b>{job.fitScore !== undefined ? <CountUp value={job.fitScore} suffix="%" /> : '—'}</b></Pill>
      </div>
      {error && <Callout tone="caution">{error}</Callout>}

      <AutopilotButton className="btn primary lg block" jobs={[{ url: job.atsUrl || job.url, title: job.title, company: job.company }]} settings={settings} goTo={goTo} label="Let Hirivo handle it" />

      <div className="folds">
        <Fold icon={<Users />} title="People to write to" open>
          <PeoplePanel job={job} settings={settings} facts={facts} voiceProfile={voiceProfile} hasKey={hasKey} onUpdateJob={onUpdateJob} goTo={goTo} onPick={(r) => (setRecipient(r), setWriting(true))} />
        </Fold>
        <Fold icon={<ListChecks />} title="Why this verdict" innerRef={why}>
          <EvidencePanel job={job} analyzed={checked} checking={checking} hasKey={hasKey} hasResume={hasResume} onRecheck={runChecks} onUpdateJob={onUpdateJob} goTo={goTo} />
        </Fold>
        <Fold icon={<FileText />} title="Tailor my resume">
          <ResumePanel job={job} facts={facts} resume={resume} settings={settings} hasKey={hasKey} onUpdateJob={onUpdateJob} goTo={goTo} />
        </Fold>
        <Fold icon={<MessageSquareText />} title="Answer a question or write a cover letter">
          <AnswerPanel job={job} facts={facts} voiceProfile={voiceProfile} settings={settings} hasKey={hasKey} goTo={goTo} />
        </Fold>
      </div>
    </div>
  );
}

function Fold({ icon, title, open, innerRef, children }: { icon: React.ReactNode; title: string; open?: boolean; innerRef?: React.Ref<HTMLDetailsElement>; children: React.ReactNode }) {
  const [start] = useState(open);
  return (
    <details className="section" open={start} ref={innerRef}>
      <summary>{icon}<span className="h2">{title}</span><span className="spacer" /></summary>
      <div className="section-body">{children}</div>
    </details>
  );
}
