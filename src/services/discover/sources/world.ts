// Lesser-known places companies post internships: investors' startup boards, the public search pages
// of hiring systems small companies use, community-kept internship lists, and Nordic startups. All are
// public pages or public feeds, read without an account. Each was checked live on 2026-12-26.
import type { MatchProfile, RawJob, SearchHost } from '../types';
import { SourceBlocked } from '../types';
import { htmlToText } from '../hn';
import { INTERN_WORDS, sleep } from './common';
import { regionOf } from '../region';

const INTERN = /\bintern(?:ship)?s?\b|trainee|working student|werkstudent|praktik|\bstage\b|co-?op\b/i;
const isIntern = (title: string) => INTERN.test(title) || INTERN_WORDS.test(title);
const date = (v: unknown) => (typeof v === 'string' ? Date.parse(v) || undefined : undefined);

/** Remote and office jobs are asked for separately, so neither crowds the other out. */
const wants = (p: MatchProfile) => ({ remote: p.search.scope === 'remote' || p.search.workModes.includes('remote'), office: p.search.scope !== 'remote' && p.search.workModes.some((m) => m !== 'remote') });

/** Internships and jobs are asked for by different names, so a search for both needs one more. */
const asks = (p: MatchProfile) => (p.search.jobType === 'both' ? 4 : 3);

async function getText(host: SearchHost, url: string): Promise<string | null> {
  const res = await host.fetchText(url, { credentials: 'omit' });
  if (res.status === 429 || res.status === 403) throw new SourceBlocked(`${new URL(url).hostname} is limiting requests; Hirivo will try again later.`);
  return res.ok ? res.text : null;
}
async function getJson(host: SearchHost, url: string): Promise<any> {
  const text = await getText(host, url);
  try {
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}
/** Asks several pages; one that fails is skipped, unless they all do. */
async function each<T>(items: T[], lanes: number, fn: (item: T) => Promise<RawJob[]>): Promise<RawJob[]> {
  const out: RawJob[] = [];
  let failed: unknown;
  let ok = 0;
  const queue = [...items];
  await Promise.all(
    Array.from({ length: lanes }, async () => {
      for (let item = queue.shift(); item !== undefined; item = queue.shift()) {
        try {
          out.push(...(await fn(item)));
          ok++;
        } catch (err) {
          failed = err;
        }
        if (queue.length) await sleep(300);
      }
    })
  );
  if (!ok && failed) throw failed;
  return out;
}

// ---- investors' startup boards (Getro) ----

/** Investors who publish every opening at the startups they backed. `india`: they back startups there too. */
export const STARTUP_BOARDS: { host: string; name: string; india?: boolean }[] = [
  { host: 'jobs.accel.com', name: 'Accel', india: true },
  { host: 'careers.antler.co', name: 'Antler', india: true },
  { host: 'jobs.generalcatalyst.com', name: 'General Catalyst', india: true },
  { host: 'jobs.techstars.com', name: 'Techstars', india: true },
  { host: 'jobs.omnivore.vc', name: 'Omnivore', india: true },
  { host: 'jobs.8vc.com', name: '8VC', india: true },
  { host: 'jobs.menlovc.com', name: 'Menlo Ventures', india: true },
  { host: 'talent.seedcamp.com', name: 'Seedcamp' },
  { host: 'careers.speedinvest.com', name: 'Speedinvest' },
  { host: 'jobs.earlybird.com', name: 'Earlybird' },
  { host: 'jobs.pointnine.com', name: 'Point Nine' },
  { host: 'jobs.kindredcapital.vc', name: 'Kindred Capital' },
  { host: 'jobs.byfounders.vc', name: 'byFounders' },
  { host: 'jobs.blackbird.vc', name: 'Blackbird' },
  { host: 'jobs.airtree.vc', name: 'Airtree' },
  { host: 'jobs.hub71.com', name: 'Hub71' },
  { host: 'jobs.primary.vc', name: 'Primary' },
  { host: 'jobs.alleycorp.com', name: 'AlleyCorp' },
  { host: 'jobs.eniac.vc', name: 'Eniac' },
  { host: 'jobs.underscore.vc', name: 'Underscore' },
  { host: 'jobs.madrona.com', name: 'Madrona' },
  { host: 'jobs.ascend.vc', name: 'Ascend' },
];

const HEADCOUNT: Record<number, [number, string]> = { 1: [10, '1 to 10'], 2: [50, '11 to 50'], 3: [200, '51 to 200'], 4: [1000, '201 to 1,000'], 5: [5000, '1,001 to 5,000'], 6: [10000, 'over 5,000'] };
const STAGE: Record<string, string> = { pre_seed: 'Pre-seed', seed: 'Seed', series_a: 'Series A', series_b: 'Series B', series_c: 'Series C' };

export function startupBoardUrls(p: MatchProfile): { url: string; name: string }[] {
  const role = p.queries.find((q) => !INTERN_WORDS.test(q)) || p.queries[0] || '';
  const kinds = [
    ...(p.search.jobType !== 'fulltime' ? [{ q: '', filter: { seniority: ['internship'] } }] : []),
    ...(p.search.jobType !== 'internship' ? [{ q: `q=${encodeURIComponent(role)}&`, filter: {} }] : []),
  ];
  return kinds.flatMap((k) => {
    const url = (host: string, filter: object) => `https://${host}/jobs?${k.q}filter=${encodeURIComponent(btoa(JSON.stringify({ ...k.filter, ...filter })))}`;
    return STARTUP_BOARDS.flatMap((b) => [
      ...(wants(p).remote ? [{ url: url(b.host, { work_mode: ['remote'] }), name: b.name }] : []),
      ...(b.india && wants(p).office ? [{ url: url(b.host, { searchable_locations: ['India'] }), name: b.name }] : []),
    ]);
  });
}

export function parseStartupBoard(html: string, investor: string): RawJob[] {
  const raw = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/)?.[1];
  let found: any[] = [];
  try {
    found = JSON.parse(raw || '{}')?.props?.pageProps?.initialState?.jobs?.found || [];
  } catch {
    /* the board changed or is down */
  }
  return found
    .filter((j) => j?.title && j.url && j.organization?.name)
    .map((j) => {
      const size = HEADCOUNT[j.organization.headCount];
      const stage = STAGE[j.organization.stage];
      const places: string[] = (j.locations?.length ? j.locations : j.searchableLocations) || [];
      return {
        source: 'startups' as const,
        sourceId: String(j.id),
        sourceLabel: `${investor} startups`,
        title: j.title,
        company: j.organization.name,
        location: places.filter((l) => l !== 'Remote').slice(0, 3).join('; ') || (j.workMode === 'remote' ? 'Remote' : ''),
        remote: j.workMode === 'remote',
        url: j.url,
        postedAt: typeof j.createdAt === 'number' ? j.createdAt * 1000 : undefined,
        tags: (j.skills || []).map((s: string) => s.toLowerCase().replace(/ \(.*\)$/, '')),
        internship: j.seniority === 'internship' || undefined,
        teamSize: size?.[0],
        companySize: size && `${size[1]} people`,
        smallTeamReason: size && size[0] <= 50 ? [stage, `${size[1]} people`].filter(Boolean).join(' · ') : undefined,
      };
    });
}

export const searchStartupBoards = (p: MatchProfile, host: SearchHost) =>
  each(startupBoardUrls(p), 4, async ({ url, name }) => parseStartupBoard((await getText(host, url)) || '', name));

// ---- hiring systems small companies use ----

export function parseWorkable(data: any): RawJob[] {
  return (data?.jobs || []).map((j: any) => {
    const remote = j.workplace === 'remote' || (j.locations || []).includes('TELECOMMUTE');
    const place = [j.location?.city, j.location?.countryName].filter(Boolean).join(', ');
    return {
      source: 'workable' as const,
      sourceId: String(j.id),
      sourceLabel: 'Workable',
      title: String(j.title || '').trim(),
      company: j.company?.title || '',
      location: place || (remote ? 'Remote' : ''),
      remote,
      url: j.url,
      postedAt: date(j.created),
      tags: [],
      snippet: htmlToText(String(j.description || '')).slice(0, 600),
      internship: isIntern(j.title || '') || undefined,
    };
  });
}
export const searchWorkable = (p: MatchProfile, host: SearchHost) =>
  each(
    p.queries.slice(0, asks(p)).flatMap((q) => [...(wants(p).office ? ['&location=India'] : []), ...(wants(p).remote ? ['&location=India&workplace=remote', ...(p.search.noAbroad ? [] : ['&workplace=remote'])] : [])].map((w) => `https://jobs.workable.com/api/v1/jobs?query=${encodeURIComponent(q)}&day_range=30${w}`)),
    1,
    async (url) => parseWorkable(await getJson(host, url))
  );

export function parseSmartRecruiters(data: any): RawJob[] {
  return (data?.content || []).map((j: any) => ({
    source: 'smartrecruiters' as const,
    sourceId: String(j.id),
    sourceLabel: 'SmartRecruiters',
    title: String(j.name || '').trim(),
    company: j.company?.name || '',
    location: j.location?.country === 'in' ? `${j.location.city || ''}, India`.replace(/^, /, '') : j.shortLocation || j.location?.city || '',
    remote: Boolean(j.location?.remote),
    url: j.applyUrl,
    postedAt: date(j.releasedDate),
    tags: [],
    internship: isIntern(j.name || '') || undefined,
  }));
}
export const searchSmartRecruiters = (p: MatchProfile, host: SearchHost) =>
  each(p.queries.slice(0, asks(p)), 1, async (q) => parseSmartRecruiters(await getJson(host, `https://jobs.smartrecruiters.com/sr-jobs/search?keyword=${encodeURIComponent(q)}&limit=100${wants(p).office ? '' : '&locationType=remote'}`)));

// ---- remotejobs.org: says exactly which countries a remote job takes ----

const country = (code: string) => {
  try {
    return new Intl.DisplayNames(['en'], { type: 'region' }).of(code) || code;
  } catch {
    return code;
  }
};
export function parseRemoteJobs(data: any): RawJob[] {
  return (data?.data || []).map((j: any) => {
    const allowed: string[] = j.location_normalization?.allowed_countries || [];
    return {
      source: 'remotejobs' as const,
      sourceId: String(j.id),
      sourceLabel: 'RemoteJobs.org',
      title: String(j.title || '').trim(),
      company: j.company?.name || '',
      location: allowed.includes('IN') ? 'India' : allowed.length ? allowed.slice(0, 3).map(country).join(', ') + (allowed.length > 3 ? ` and ${allowed.length - 3} more countries` : '') : j.location || 'Remote',
      remote: !/hybrid|on-?site/i.test(j.location || ''),
      url: j.url,
      postedAt: date(j.posted_at),
      salary: j.salary_text || undefined,
      tags: (j.search_facts?.mentioned_skills || []).map((s: string) => s.toLowerCase()),
      snippet: htmlToText(String(j.description || '')).slice(0, 600),
      internship: j.type === 'Internship' || isIntern(j.title || '') || undefined,
    };
  });
}
export const searchRemoteJobs = (p: MatchProfile, host: SearchHost) =>
  each(p.queries.slice(0, asks(p)), 1, async (q) => parseRemoteJobs(await getJson(host, `https://remotejobs.org/api/v1/jobs?q=${encodeURIComponent(q)}&limit=50`)));

// ---- internship lists kept by students on GitHub ----

const LISTS = ['2027-AI-College-Jobs', '2027-SWE-College-Jobs'];

export function parseInternList(md: string, now = Date.now()): RawJob[] {
  const out: RawJob[] = [];
  for (const line of md.split('\n')) {
    if (!line.startsWith('| <a')) continue;
    const cells = line.split(/\s*\|\s*/).slice(1);
    const company = htmlToText(cells[0] || '').trim();
    const place = (cells[2] || '').replace(/\s*\+\d+$/, '').trim();
    const url = line.match(/<a href="([^"]+)"><img/)?.[1]?.replace(/&amp;/g, '&');
    const age = Number(line.match(/\|\s*(\d+)d\s*\|\s*$/)?.[1]);
    if (!company || !cells[1] || !url) continue;
    out.push({
      source: 'github',
      sourceId: url,
      sourceLabel: 'Student internship list',
      title: htmlToText(cells[1]).trim(),
      company,
      location: place,
      remote: /remote/i.test(place),
      url,
      postedAt: Number.isFinite(age) ? now - age * 86_400_000 : undefined,
      tags: [],
      internship: true,
    });
  }
  return out;
}
/** The other big list students keep (every season's internships, as data). */
const DATA_LIST = 'https://raw.githubusercontent.com/vanshb03/Summer2027-Internships/dev/.github/scripts/listings.json';
export function parseInternData(text: string): RawJob[] {
  return (JSON.parse(text) as any[])
    .filter((j) => j.active && j.is_visible !== false && j.url && j.title && j.company_name)
    .map((j) => {
      const places: string[] = j.locations || [];
      return {
        source: 'github' as const,
        sourceId: j.id,
        sourceLabel: 'Student internship list',
        title: j.title,
        company: j.company_name,
        location: places.slice(0, 4).join('; '),
        remote: places.some((l) => /remote/i.test(l)),
        url: j.url,
        postedAt: j.date_posted ? j.date_posted * 1000 : undefined,
        tags: [],
        internship: true,
      };
    });
}
export const searchInternLists = (_p: MatchProfile, host: SearchHost) =>
  each([...LISTS.map((repo) => ({ url: `https://raw.githubusercontent.com/speedyapply/${repo}/main/INTERN_INTL.md`, read: (t: string) => parseInternList(t) })), { url: DATA_LIST, read: parseInternData }], 2, async ({ url, read }) => {
    const text = await getText(host, url);
    // The whole list is thousands of rows, nearly all in the US: keep what can be taken from India.
    return text ? read(text).filter((j) => regionOf(j).openTo !== 'limited') : [];
  });

// ---- The Hub: startups in Denmark, Sweden, Norway, Finland and beyond ----

export function parseTheHub(html: string): RawJob[] {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const out: RawJob[] = [];
  for (const card of Array.from(doc.querySelectorAll('.card-job-find-list'))) {
    const text = (e: Element | null | undefined) => (e?.textContent || '').replace(/\s+/g, ' ').trim();
    const path = card.querySelector('a[href^="/jobs/"]')?.getAttribute('href');
    const title = text(card.querySelector('.card-job-find-list__position'));
    const [company, location, kind] = Array.from(card.querySelectorAll('.bullet-inline-list span')).map(text).filter(Boolean);
    if (!path || !title || !company) continue;
    out.push({ source: 'thehub', sourceId: path.split('/').pop()!, sourceLabel: 'The Hub', title, company, location: location || 'Remote', remote: true, url: `https://thehub.io${path}`, tags: [], internship: /intern/i.test(kind || '') || isIntern(title) || undefined });
  }
  return out;
}
export const searchTheHub = async (p: MatchProfile, host: SearchHost) =>
  parseTheHub((await getText(host, `https://thehub.io/jobs?search=${p.search.jobType === 'internship' ? 'intern' : encodeURIComponent(p.queries.find((q) => !INTERN_WORDS.test(q)) || '')}&isRemote=true`)) || '');
