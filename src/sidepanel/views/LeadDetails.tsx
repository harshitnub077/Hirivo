import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Building2, Check, Copy, ExternalLink, FileText, MessageSquareText, UserRound } from 'lucide-react';
import { db, type CompanyPost, type DiscoveredJob } from '../../db';
import { linkedInPeopleSearchUrl } from '../../services/contacts/linkedinPeople';
import { postingContacts } from '../../services/contacts/posting';
import { readPostingInfo } from '../../services/discover/screen';
import { companyPage, companyPageUrl } from '../../services/linkedinCompany';
import { openUrl } from '../../services/outreach';
import { addLinkedInTasks } from '../../services/people';
import { companyDomainOf } from '../../services/companyDomain';
import { timeAgo } from '../ui';

export function Link({ url, children }: { url: string; children?: React.ReactNode }) {
  return <a href={url} onClick={(e) => (e.preventDefault(), openUrl(url))} title={url}>{children ?? url.replace(/^https?:\/\/(?:www\.)?/, '').replace(/\/$/, '')}</a>;
}

/** Everything known about one lead: who is hiring, the company, its hiring posts, and the links. */
export function LeadDetails({ job }: { job: DiscoveredJob }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const info = job.posting;
  const pageUrl = companyPageUrl(info?.companyUrl);
  const company = useLiveQuery(() => (pageUrl ? db.companyPages.get(pageUrl) : undefined), [pageUrl]);
  const facts = useLiveQuery(() => db.facts.toArray(), []) ?? [];

  // Read what the search hasn't got to yet. Signed-out pages only; the user's account is not used.
  useEffect(() => {
    if (job.source !== 'linkedin' || typeof chrome === 'undefined' || !chrome.runtime?.id) return;
    let gone = false;
    (async () => {
      setBusy(true);
      try {
        const read = job.posting ?? (await readPostingInfo(job));
        await companyPage(read?.companyUrl);
      } catch {
        if (!gone) setError('LinkedIn is asking Hirivo to slow down. Try again in a few minutes, or open the job.');
      } finally {
        if (!gone) setBusy(false);
      }
    })();
    return () => void (gone = true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [job.id]);

  const domain = companyDomainOf(company?.website);
  const named = info ? postingContacts(info.description, domain) : null;
  const poster = info?.poster;
  const people = [...(poster ? [{ ...poster, note: info?.shared ? 'passed this on; may not be the one hiring' : 'posted this' }] : []), ...(named?.people ?? []).filter((p) => p.name !== poster?.name).map((p) => ({ name: p.name, role: p.role, email: p.email, profileUrl: p.profileUrl, note: 'named in the job' }))];
  const others = (company?.people ?? []).filter((p) => p.profileUrl !== poster?.profileUrl);
  const posts = (company?.posts ?? []).filter((p) => p.hiring);

  const copyText = async (key: string, text: string) => {
    await navigator.clipboard.writeText(text).catch(() => undefined);
    setCopied(key);
    setTimeout(() => setCopied(null), 2500);
  };
  const write = async (p: { name: string; role?: string; profileUrl?: string }) => {
    const id = `${job.id}|${p.profileUrl}`;
    await addLinkedInTasks([{ id, tier: 3, name: p.name, role: p.role, why: 'Posted this job', profileUrl: p.profileUrl, contactType: 'COLD_HIRING_MGR', relevance: 100, inPosting: true }], { id: job.id, company: job.company, title: job.title, description: info?.description }, facts);
    const note = (await db.linkedinTasks.get(id))?.note;
    if (note) await copyText(id, note);
    await openUrl(p.profileUrl!);
  };

  const rows = [
    ['Website', company?.website && <Link url={company.website} />],
    ['LinkedIn page', pageUrl && <Link url={pageUrl} />],
    ['Industry', company?.industry || info?.industry],
    ['Size', company?.size ?? job.companySize],
    ['Head office', company?.headquarters],
    ['Founded', company?.founded],
    ['Type', company?.type],
  ].filter((r) => r[1]) as [string, React.ReactNode][];
  const jobRows = [
    ['Company check', job.record],
    ['Link', <Link key="l" url={job.url} />],
    ['Apply on', info?.applyUrl && <Link url={info.applyUrl}>{new URL(info.applyUrl).hostname.replace(/^www\./, '')}</Link>],
    ['Applicants', info?.applicants?.replace(/\s*applicants?$/i, '') ?? job.applicants?.toLocaleString('en-IN')],
    ['Level', info?.seniority],
    ['Type', info?.employment],
  ].filter((r) => r[1]) as [string, React.ReactNode][];

  return (
    <div className="lead fade-in" aria-busy={busy}>
      <section>
        <h4><UserRound /> Hiring person</h4>
        {people.map((p) => (
          <div key={p.name} className="lead-person">
            <div className="small"><b>{p.name}</b> <span className="muted">{[p.role, p.note].filter(Boolean).join(' · ')}</span></div>
            {p.email && <div className="small"><button className="linklike" onClick={() => copyText(p.email!, p.email!)}>{copied === p.email ? 'Copied' : p.email}</button></div>}
            {p.profileUrl && (
              <div className="row wrap" style={{ gap: 6 }}>
                <button className="btn sm" onClick={() => write(p)}>{copied === `${job.id}|${p.profileUrl}` ? <Check /> : <Copy />} Copy a note and open profile</button>
                <span className="small"><Link url={p.profileUrl} /></span>
              </div>
            )}
          </div>
        ))}
        {!people.length && <p className="small muted">{busy ? 'Reading the job on LinkedIn…' : info ? 'This job doesn’t say who posted it.' : 'Not known yet.'}</p>}
        {named?.inbox && <div className="small">The job gives this address: <button className="linklike" onClick={() => copyText('inbox', named.inbox!)}>{copied === 'inbox' ? 'Copied' : named.inbox}</button></div>}
        {others.length > 0 && <div className="small"><span className="muted">Also works there: </span>{others.slice(0, 4).map((p, i) => <span key={p.profileUrl}>{i > 0 && ', '}<Link url={p.profileUrl}>{p.name}</Link></span>)}</div>}
        <div className="small"><Link url={linkedInPeopleSearchUrl(job.company)}>Find founders and HR at {job.company} on LinkedIn <ExternalLink /></Link></div>
      </section>

      {(rows.length > 0 || busy) && (
        <section>
          <h4><Building2 /> {company?.name || job.company}</h4>
          {rows.length ? <dl>{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl> : <p className="small muted">Reading the company page…</p>}
          {company?.about && <details><summary className="small">About them</summary><p className="small muted">{company.about}</p></details>}
        </section>
      )}

      {posts.length > 0 && (
        <section>
          <h4><MessageSquareText /> Their hiring posts</h4>
          {posts.slice(0, 5).map((p) => <Post key={p.url} post={p} />)}
        </section>
      )}

      <section>
        <h4><FileText /> The job</h4>
        <dl>{jobRows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
        {info?.description && <details><summary className="small">Read the full description</summary><p className="small lead-text">{info.description}</p></details>}
      </section>
      {error && <p className="small muted" role="status">{error}</p>}
    </div>
  );
}

export function Post({ post, company }: { post: CompanyPost; company?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="lead-post">
      {(company || post.at) && <div className="small"><b>{company}</b> {post.at && <span className="muted">{timeAgo(post.at)}</span>}</div>}
      <p className="small">{post.text.length > 220 ? `${post.text.slice(0, 220).trimEnd()}…` : post.text}</p>
      <div className="row wrap" style={{ gap: 10 }}>
        <span className="small"><Link url={post.url}>Open the post <ExternalLink /></Link></span>
        <button className="linklike small" onClick={async () => { await navigator.clipboard.writeText(post.url).catch(() => undefined); setCopied(true); setTimeout(() => setCopied(false), 2000); }}>{copied ? 'Copied' : 'Copy link'}</button>
      </div>
    </div>
  );
}
