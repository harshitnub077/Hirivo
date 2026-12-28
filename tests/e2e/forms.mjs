// Fills real, live application forms with a made-up profile, one on each hiring system, in the built
// extension. Submitting is off, there is no resume file and no AI key, so nothing is sent anywhere.
// Usage: npm run build && npm run test:forms [-- <url> …]
import { sleep, withExtension } from './chrome.mjs';

const json = (u) => fetch(u).then((r) => r.json());
const first = async (name, get) => ({ name, url: await get().catch(() => undefined) });
const given = process.argv.slice(2).filter((a) => a.startsWith('http'));
const forms = given.length
  ? given.map((url) => ({ name: new URL(url).hostname, url }))
  : await Promise.all([
      first('Greenhouse', async () => (await json('https://boards-api.greenhouse.io/v1/boards/gitlab/jobs')).jobs[0].absolute_url),
      first('Lever', async () => (await json('https://api.lever.co/v0/postings/rws?mode=json'))[0].hostedUrl),
      first('Ashby', async () => (await json('https://api.ashbyhq.com/posting-api/job-board/notion')).jobs[0].jobUrl),
      first('Workable', async () => (await json('https://apply.workable.com/api/v1/widget/accounts/huggingface')).jobs[0].url),
      first('SmartRecruiters', async () => { const j = (await json('https://api.smartrecruiters.com/v1/companies/Canva/postings?limit=1')).content[0]; return `https://jobs.smartrecruiters.com/Canva/${j.id}`; }),
      first('Teamtailor', async () => (await (await fetch('https://career.teamtailor.com/jobs.rss')).text()).match(/<item>[\s\S]*?<link>([^<]+)/)[1]),
      first('Personio', async () => (await (await fetch('https://personio.jobs.personio.de/xml')).text()).match(/<applyUrl>([^<]+)/)[1]),
    ]);

let failed = 0;
await withExtension(Number(process.env.PORT || 9371), async ({ page, put, rows }) => {
  await put('settings', 'config', {
    setupDone: true, autoFillForms: false, userFullName: 'Test Student', userEmail: 'test.student@example.com', userPhone: '+91 90000 00000', preferredLocation: 'Bengaluru, Karnataka', country: 'India', authorizedCountries: 'India',
    userCollege: 'IIT Roorkee', degree: 'B.Tech, Computer Science', graduationYear: '2028', noticePeriod: 'Immediately', earliestStart: '2 weeks', expectedCtc: '6 LPA', expectedStipend: '20000', linkedinUrl: 'https://www.linkedin.com/in/example', githubUrl: 'https://github.com/example',
    willingToRelocate: 'yes', languages: 'English, Hindi', eeoDecline: true, acceptRoutine: true, availableMonths: 6,
  });
  await put('resumes', 'primary', { rawText: 'Test Student. Python, PyTorch.', uploadedAt: Date.now(), wordCount: 4 });
  // Two at a time, as Hirivo itself never opens more.
  const queue = forms.filter((f) => f.url || (failed++, console.log(`FAIL  ${f.name}  no open job to test with`), false));
  await Promise.all([0, 1].map(async () => {
    for (let f = queue.shift(); f; f = queue.shift()) {
      const at = Date.now();
      const r = await page.run(`new Promise((ok) => chrome.runtime.sendMessage({ action: 'AP_APPLY', url: ${JSON.stringify(f.url)}, submit: false, keepTab: false }, (x) => ok(x || { status: 'no answer' })))`);
      const ok = r.filled >= 3 && r.status !== 'failed';
      if (!ok) failed++;
      console.log(`${ok ? 'PASS' : 'FAIL'}  ${f.name}  ${r.status}${r.needs ? ` (${r.needs})` : ''}: ${r.filled} answered, ${r.left?.length ?? 0} left, ${Math.round((Date.now() - at) / 1000)} s${r.error ? `  ${r.error}` : ''}\n      ${f.url}`);
      for (const l of (r.left || []).slice(0, 14)) console.log(`      ${l.required ? '*' : ' '} ${l.label.slice(0, 90)}  →  ${(l.note || 'needs the AI key').slice(0, 90)}`);
    }
  }));
  await sleep(200);
  void rows;
});
console.log(failed ? `\n${failed} failed` : '\nAll forms were read and filled. Nothing was submitted.');
process.exit(failed ? 1 : 0);
