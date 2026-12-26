import { useState } from 'react';
import { ArrowRight, Download, RefreshCw, ScanSearch } from 'lucide-react';
import type { JobSnapshot } from '../../db';
import { saveHiringPostsFromActivePage, saveJobsFromActivePage, type ActivePage } from '../page';
import { isPostsWebSearch } from '../../services/hiringPosts';
import { Callout } from '../ui';

export interface PageBarProps {
  page: ActivePage | null;
  pageJob: JobSnapshot | null;
  scanning: boolean;
  error: string | null;
  onCheck: () => void;
  onOpen: () => void;
}

type Kind = 'posts' | 'list' | 'job';

/** What the open page is good for. Decided from its address alone; nothing is read until a click. */
export function pageKind(url: string): Kind | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const host = u.hostname.replace(/^www\./, '');
  if (isPostsWebSearch(url)) return 'posts';
  if (/(^|\.)linkedin\.com$/.test(host)) {
    if (/^\/(?:feed|search\/results\/(?:content|all))|\/posts\/?$/.test(u.pathname)) return 'posts';
    if (/^\/jobs\/view\//.test(u.pathname)) return 'job';
    if (/^\/jobs/.test(u.pathname)) return 'list';
    return null;
  }
  if (/naukri\.com$/.test(host)) return /^\/job-listings/.test(u.pathname) ? 'job' : 'list';
  if (/(^|\.)indeed\./.test(host)) return /viewjob/.test(u.pathname) ? 'job' : 'list';
  if (/(wellfound\.com|instahyre\.com|cutshort\.io|foundit\.in)$/.test(host)) return /\/jobs?\/[^/]*\d/.test(u.pathname) ? 'job' : 'list';
  if (/(greenhouse\.io|lever\.co|ashbyhq\.com|workable\.com|myworkdayjobs\.com|smartrecruiters\.com|internshala\.com|unstop\.com)$/.test(host) || /career|jobs?\b|intern/i.test(u.host + u.pathname)) return 'job';
  return null;
}

/** One strip with the one useful thing to do with the page that's open. */
export function PageBar({ page, pageJob, scanning, error, onCheck, onOpen, onSaved, saveOnly }: PageBarProps & { onSaved?: () => void; saveOnly?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'ok' | 'caution'; text: string } | null>(null);
  const kind = page ? pageKind(page.url) : null;
  if (saveOnly && kind !== 'list' && kind !== 'posts') return null; // Matches collects jobs; checking one is on Home
  if (!page || (!kind && !pageJob)) return error ? <Callout tone="caution">{error}</Callout> : null;

  const run = async (fn: () => Promise<string>) => {
    setBusy(true);
    setMessage(null);
    try {
      setMessage({ tone: 'ok', text: await fn() });
      onSaved?.();
    } catch (err: any) {
      setMessage({ tone: 'caution', text: err.message });
    } finally {
      setBusy(false);
    }
  };
  const saveJobs = () => run(async () => `Saved ${(await saveJobsFromActivePage()).count} jobs to Matches → Saved.`);
  const savePosts = () =>
    run(async () => {
      const { count, offTopic, noCompany } = await saveHiringPostsFromActivePage();
      const left = [offTopic ? `${offTopic} for other roles` : '', noCompany ? `${noCompany} naming no company` : ''].filter(Boolean).join(' and ');
      if (!count) throw new Error(`No hiring posts for your roles here${left ? ` (left out ${left})` : ''}. Scroll to load more, then try again.`);
      return `Saved ${count} hiring ${count === 1 ? 'post' : 'posts'} to Matches → Saved, with who wrote ${count === 1 ? 'it' : 'them'}.${left ? ` Left out ${left}.` : ''}`;
    });

  const checked = pageJob && kind !== 'list' && kind !== 'posts';
  const working = busy || scanning;
  return (
    <section className="pagebar">
      <div className="row">
        <div className="grow">
          <div className="small muted">Open now · {page.host}</div>
          <div className="h2 truncate">{checked ? `${pageJob.title} · ${pageJob.company}` : kind === 'posts' ? 'Hiring posts' : kind === 'list' ? 'A list of jobs' : 'Looks like a job'}</div>
        </div>
        {checked ? (
          <button className="btn" onClick={onOpen}>
            Open <ArrowRight />
          </button>
        ) : (
          <button
            className="btn"
            disabled={working}
            onClick={kind === 'posts' ? savePosts : kind === 'list' ? saveJobs : onCheck}
            title={kind === 'posts' ? 'Reads the posts already loaded on this page. Hirivo never scrolls, clicks or messages on LinkedIn.' : undefined}
          >
            {working ? <RefreshCw className="spin" /> : kind === 'job' ? <ScanSearch /> : <Download />}
            {working ? 'Reading…' : kind === 'posts' ? 'Save posts' : kind === 'list' ? 'Save jobs' : 'Check it'}
          </button>
        )}
      </div>
      {(message || error) && <Callout tone={message?.tone ?? 'caution'}>{message?.text ?? error}</Callout>}
    </section>
  );
}
