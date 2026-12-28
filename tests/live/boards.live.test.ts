// The self-growing board list, the remote-job feeds, and posts and articles, against the real sites.
import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../../src/db';
import { patchSettings } from '../../src/db/settings';
import { getMatchProfile } from '../../src/services/discover';
import { scoreJob } from '../../src/services/discover/rank';
import { readBoard, searchCompanyBoards } from '../../src/services/companyBoards';
import { searchFeeds } from '../../src/services/discover/sources/feeds';
import { searchWeb } from '../../src/services/discover/sources/web';
import type { MatchProfile, RawJob, SearchHost } from '../../src/services/discover/types';

const host = {
  fetchText: async (url: string, init?: RequestInit) => {
    const r = await fetch(url, { signal: AbortSignal.timeout(25_000), ...init }).catch(() => null);
    return { ok: !!r?.ok, status: r?.status ?? 0, url, text: r?.ok ? await r.text() : '' };
  },
} as SearchHost;
let p: MatchProfile;
const show = (name: string, jobs: RawJob[]) => {
  const fit = jobs.map((j) => ({ j, s: scoreJob(j, p) })).filter((x) => x.s).sort((a, b) => b.s!.score - a.s!.score);
  const by: Record<string, number> = {};
  for (const j of jobs) by[j.sourceLabel] = (by[j.sourceLabel] || 0) + 1;
  console.log(`${name}: ${jobs.length} read, ${fit.length} fit. ${name === 'boards' ? '' : JSON.stringify(by)}\n${fit.slice(0, 25).map(({ j, s }) => `  ${s!.score} ${j.title} | ${j.company} | ${j.location} | ${j.sourceLabel} | ${j.url.slice(0, 90)}`).join('\n')}`);
};

describe('new sources', () => {
  beforeAll(async () => {
    await patchSettings({ chosenRoles: ['AI Intern', 'Machine Learning Intern'], targetRoles: ['ai', 'ml', 'machine learning', 'deep learning', 'genai', 'llm', 'nlp', 'computer vision', 'artificial intelligence'], search: { jobType: 'both', scope: 'india', city: '', radiusKm: 25, workModes: ['remote', 'hybrid', 'onsite'], experience: 'fresher', postedWithinDays: 30 } });
    p = await getMatchProfile();
  });
  it('reads one board on each hiring system', async () => {
    const boards = [['greenhouse', 'gitlab'], ['lever', 'mistral'], ['ashby', 'notion'], ['recruitee', 'bunq'], ['workable', 'huggingface'], ['smartrecruiters', 'Canva'], ['personio', 'personio'], ['teamtailor', 'career']] as const;
    const got = await Promise.all(boards.map(async ([ats, slug]) => [ats, await readBoard({ ats, slug }, host).catch((e) => e.message)] as const));
    for (const [ats, jobs] of got) console.log(ats, Array.isArray(jobs) ? `${jobs.length} ${JSON.stringify({ ...jobs[0], snippet: undefined })}` : jobs);
    expect(got.filter(([, j]) => Array.isArray(j) && j.length && j[0].title && j[0].postedAt).length).toBeGreaterThanOrEqual(6);
  });
  it('reads the companies’ own boards', async () => {
    const at = Date.now();
    const jobs = await searchCompanyBoards(p, host);
    const rows = await db.boards.toArray();
    console.log(`${rows.filter((b) => b.checkedAt && b.checkedAt < at).length} gave no answer, ${rows.filter((b) => b.misses).length} gone, ${rows.filter((b) => b.checkedAt).length} of ${rows.length} boards in ${Math.round((Date.now() - at) / 1000)} s, ${rows.reduce((n, b) => n + (b.jobs?.length || 0), 0)} roles open to India`);
    show('boards', jobs);
    expect(jobs.length).toBeGreaterThan(5);
  }, 170_000);
  it('reads the feeds', async () => {
    const jobs = await searchFeeds(host);
    show('feeds', jobs);
    expect(jobs.length).toBeGreaterThan(100);
  });
  it('reads posts and articles', async () => {
    const jobs = await searchWeb(p, host);
    show('web', jobs);
    const learned = (await db.boards.toArray()).filter((b) => b.seenIn !== 'Hirivo’s list');
    console.log(`learned ${learned.length} companies: ${learned.slice(0, 30).map((b) => `${b.slug} (${b.seenIn}, ${b.jobs?.length ?? '–'})`).join(', ')}`);
    expect(jobs.length).toBeGreaterThan(0);
  }, 90_000);
});
