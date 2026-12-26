// Presses Start in the built extension with a real AI-internship search and no matches yet, and checks
// that a search begins at once, says what it is doing, and brings back jobs. Reads public job sites;
// sending and submitting are off and nothing can reach the minimum score, so nobody is contacted.
// Usage: npm run build && npm run test:search
import { sleep, until, withExtension } from './chrome.mjs';

let failed = 0;
const check = (name, ok, detail = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${String(detail).slice(0, 900)})` : ''}`);
};
const now = Date.now();
await withExtension(9352, async ({ page, text, click, rows, put }) => {
  // The "AI / ML" starting point in Setup.
  const roles = ['AI Intern', 'Machine Learning Intern', 'Generative AI Intern'];
  const words = ['ai', 'ml', 'artificial intelligence', 'machine learning', 'deep learning', 'generative ai', 'genai', 'gen ai', 'llm', 'nlp', 'computer vision'];
  await put('settings', 'config', {
    setupDone: true, groqApiKey: 'gsk_not_a_real_key', chosenRoles: roles, targetRoles: words,
    search: { jobType: 'both', scope: 'india', city: '', radiusKm: 25, workModes: ['remote'], experience: 'fresher', postedWithinDays: 7 },
    autopilot: { enabled: false, sendEmails: false, submitForms: false, linkedinNotes: false, autoApply: false, minScore: 1000, peoplePerCompany: 1 },
  });
  await put('resumes', 'primary', { rawText: 'Test Student. Python, PyTorch, React.', updatedAt: now });
  await page.send('Page.reload');
  await until(async () => (await text()).includes('Ready when you are'));
  await click('button', 'Start');
  await sleep(300);
  await click('button', 'Start now');
  const pressed = Date.now();
  const line = async (sel) => (await page.run(`document.querySelector('${sel}')?.innerText || ''`)).replace(/\s+/g, ' ');
  await until(async () => /Searching|Starting/.test(await line('.hero-status')), 5000);
  check('Start begins a search at once', true, `${((Date.now() - pressed) / 1000).toFixed(1)} s: ${await line('.hero-status')}`);

  // The search belongs to the extension, not to a screen: moving around must not lose it.
  await click('.tabbar button', 'Matches');
  await sleep(4000);
  check('Matches shows the same search', /Searching/.test(await text()), (await text()).replace(/\s+/g, ' ').slice(0, 160));
  await click('.tabbar button', 'Home');
  const seen = new Set();
  const run = async () => (await rows('searchRun'))[0];
  const firstJobs = { at: 0 };
  while (Date.now() - pressed < 420_000) {
    const now = await line('.hero-status');
    if (!seen.has(now)) { seen.add(now); console.log(`   ${((Date.now() - pressed) / 1000).toFixed(0)} s  ${now}`); }
    const r = await run();
    if (!firstJobs.at && (await rows('discovered')).length) firstJobs.at = Date.now();
    if (r?.finishedAt || (process.argv.includes('--quick') && r?.phase !== 'searching')) break;
    await sleep(1000);
  }
  await sleep(500);
  console.log(`   at the end: ${await line('.hero-status')}`);
  check('first matches appear quickly', firstJobs.at && firstJobs.at - pressed < 30_000, `${((firstJobs.at - pressed) / 1000).toFixed(0)} s`);
  const f = await rows('sourceFetches');
  const jobs = await rows('discovered');
  console.log('   ' + f.map((x) => `${x.id} ${x.error ? `ERR ${x.error.slice(0, 80)}` : x.count}`).join('\n   '));
  const by = {};
  for (const j of jobs) by[j.source] = (by[j.source] || 0) + 1;
  console.log(`   kept: ${JSON.stringify(by)}, 60 or more: ${jobs.filter((j) => j.score >= 60).length}, companies: ${new Set(jobs.map((j) => j.company)).size}`);
  // Counts only: the people on these pages didn't ask to be in a test log.
  const li = jobs.filter((j) => j.source === 'linkedin');
  const pages = await rows('companyPages');
  const linkedin = f.find((x) => x.id === 'linkedin');
  console.log(`   LinkedIn: ${li.length} matches, ${li.filter((j) => j.posting).length} read, ${li.filter((j) => j.posting?.poster).length} name who posted them; slowed down: ${Boolean(linkedin?.limited || linkedin?.error)}`);
  console.log(`   company pages: ${pages.length}, with a website: ${pages.filter((c) => c.website).length}, posts: ${pages.flatMap((c) => c.posts).length}, hiring posts: ${pages.flatMap((c) => c.posts).filter((p) => p.hiring).length}`);
  const tally = (list, key) => JSON.stringify(list.reduce((o, j) => ({ ...o, [j[key] ?? '-']: (o[j[key] ?? '-'] || 0) + 1 }), {}));
  console.log(`   region: ${tally(jobs, 'region')}, open to: ${tally(jobs, 'openTo')}`);
  const interns = jobs.filter((j) => j.internship || /\bintern/i.test(j.title));
  console.log(`   internships: ${interns.length}, jobs: ${jobs.length - interns.length}; found under another name: ${jobs.filter((j) => j.matchReasons.some((r) => r.startsWith('Close to'))).length}; score changed by the full posting: ${jobs.filter((j) => j.baseScore !== undefined && j.baseScore !== j.score).length}; ask for too many years: ${jobs.filter((j) => j.matchReasons.some((r) => r.startsWith('Asks for'))).length}`);
  const shala = jobs.filter((j) => j.source === 'internshala');
  console.log(`   Internshala: ${shala.length} listings, ${shala.filter((j) => j.record).length} checked, ${shala.filter((j) => j.record && j.scamLevel === 'risk').length} hidden as doubtful`);
  console.log(`   abroad and open: ${jobs.filter((j) => j.region === 'abroad' && j.openTo !== 'limited').slice(0, 12).map((j) => `${j.title} @ ${j.company} [${j.location}] ${j.source}`).join('; ')}`);
  await click('.tabbar button', 'Matches');
  await sleep(800);
  const top = await page.run(`[...document.querySelectorAll('.match')].slice(0, 10).map((m) => m.querySelector('.joburl a')?.href || '')`);
  check('Matches opens on LinkedIn jobs, each with its link', !li.length || (top.length > 0 && top.every((u) => u.includes('linkedin.com/jobs/view/'))), top[0]);
  check('nothing was handed over or sent', !(await rows('autopilot')).length && !(await rows('outreach')).length);
  check('it finds matches', jobs.length > 0, `${jobs.length}: ${jobs.sort((a, b) => b.score - a.score).slice(0, 12).map((j) => `${j.score} ${j.title} @ ${j.company} [${j.source}]`).join('; ')}`);
});
process.exitCode = failed ? 1 : 0;
