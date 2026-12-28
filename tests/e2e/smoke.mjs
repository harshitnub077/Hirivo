// Loads the built extension in a throwaway headless Chrome profile and walks every screen. Needs no
// keys and sends nothing: it checks that first-run Setup appears, each tab and Settings page opens,
// and neither the panel nor the background worker logs an error.
// Usage: npm run build && npm run test:smoke   (needs Chrome; set CHROME_PATH if unusual)
import { errorsOf, sleep, until, withExtension } from './chrome.mjs';

let failed = 0;
const check = (name, ok, detail = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${String(detail).slice(0, 300)})` : ''}`);
};
await withExtension(9351, async ({ page, bg, text, click, put }) => {
  const overflow = () => page.run('document.documentElement.scrollWidth - innerWidth');
  check('background worker starts', true, `Hirivo ${await bg.run('chrome.runtime.getManifest().version')}`);
  await until(async () => (await text()).includes('AI key'));
  check('first run opens Setup', await page.run(`!!document.querySelector('.stepper')`));

  // Leave Setup the way a finished user has, then open every screen.
  await put('settings', 'config', { setupDone: true });
  await page.send('Page.reload');
  await until(async () => page.run(`!!document.querySelector('.tabbar')`).catch(() => false));
  for (const tab of ['Home', 'Matches', 'Connections', 'Tracker']) {
    await click('.tabbar button', tab);
    await sleep(500);
    const t = await text();
    check(`${tab} opens`, t.length > 60 && (await overflow()) <= 0, t.replace(/\s+/g, ' ').slice(0, 110));
  }
  // Internships and jobs: the filter shows one, the other, or both.
  const found = (n, title, internship) => put('discovered', `linkedin:${n}`, { source: 'linkedin', sourceLabel: 'LinkedIn', kind: 'job', title, company: `Example ${n}`, location: 'Remote', remote: true, url: `https://www.linkedin.com/jobs/view/${n}/`, tags: [], score: 80, matchReasons: [], status: 'new', firstSeenAt: Date.now(), screenedAt: Date.now(), scamLevel: 'clear', internship });
  await found(1, 'AI Intern', true);
  await found(2, 'AI Engineer', false);
  await page.send('Page.reload'); // rows written from outside the app don't update it live
  await sleep(500);
  await until(async () => page.run(`!!document.querySelector('.tabbar')`).catch(() => false));
  await click('.tabbar button', 'Matches');
  const titles = async () => page.run(`[...document.querySelectorAll('.match h3')].map((h) => h.innerText).sort().join()`);
  await until(async () => (await titles()) === 'AI Engineer,AI Intern');
  const seen = [];
  for (const kind of ['Internships', 'Jobs', 'All']) {
    await click('.seg button', kind);
    await sleep(400);
    seen.push(await titles());
  }
  check('Matches: internships, jobs, both', seen.join(' / ') === 'AI Intern / AI Engineer / AI Engineer,AI Intern', seen.join(' / '));
  await page.run(`document.querySelector('.match [aria-label="Not interested"]').click()`);
  await until(async () => (await page.run(`document.querySelectorAll('.match').length`)) === 1);
  await click('.toast button', 'Undo');
  await until(async () => (await titles()) === 'AI Engineer,AI Intern');
  check('Matches: hiding one can be undone', true);
  check('Matches: the dial shows the score', await (async () => (await sleep(900), page.run(`(() => { const d = document.querySelector('.dial .fill'), c = getComputedStyle(d); return parseFloat(c.strokeDashoffset) === 0 && parseFloat(c.strokeDasharray) === 80 && document.querySelector('.dial b').innerText === '80'; })()`)))());
  check('Inter is loaded', await page.run(`[...document.fonts].some((f) => f.family.includes('Inter') && f.status === 'loaded')`));
  await click('.tabbar button', 'Home');
  await sleep(300);
  check('Home counts no quota', !/reached today|waiting/i.test(await text()));

  // Upload a connections file the way a user does, and see a message for each person who hires.
  await click('.tabbar button', 'Connections');
  await until(async () => page.run(`!!document.querySelector('input[type=file]')`));
  const csv = 'First Name,Last Name,URL,Email Address,Company,Position,Connected On\\nPriya,Shah,https://www.linkedin.com/in/example-p,priya@acme.example,Acme Labs,Founder,01 Jan 2024\\nRavi,Rao,https://www.linkedin.com/in/example-r,,,,02 Jan 2026\\n';
  await page.run(`(() => { const d = new DataTransfer(); d.items.add(new File(['${csv}'], 'Connections.csv')); const i = document.querySelector('input[type=file]'); i.files = d.files; i.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await until(async () => (await text()).includes('Priya Shah'));
  check('Connections: says who has no job listed', (await text()).includes('1 connection has no job listed'));
  await click('.track-main', 'Priya Shah');
  await sleep(300);
  const versions = await page.run(`document.querySelectorAll('.track-body .grid-2 select')[0].options.length`);
  check('Connections: several messages for one person', versions >= 4 && (await page.run(`document.querySelector('.track-body textarea').value`)).startsWith('Hi Priya,'), versions);
  await click('.track-body button', 'Email');
  await sleep(300);
  check('Connections: email is filled in', await page.run(`document.querySelector('.track-body input[type=email]').value === 'priya@acme.example' && [...document.querySelectorAll('.track-body button')].some((b) => b.innerText.includes('Open in Gmail') && !b.disabled)`));

  await click('button', 'Settings');
  await until(() => page.run(`document.querySelectorAll('.setting').length > 0`));
  const pages = await page.run(`document.querySelectorAll('.setting').length`);
  for (let i = 0; i < pages; i++) {
    const name = await page.run(`(() => { const e = document.querySelectorAll('.setting')[${i}]; const n = e.innerText.split('\\n')[0]; e.click(); return n; })()`);
    await sleep(300);
    const title = await page.run(`document.querySelector('h1')?.innerText`);
    check(`Settings: ${name}`, title === name && (await overflow()) <= 0);
    await click('.content button', 'Settings');
    await sleep(200);
  }
  const errors = [...errorsOf(page), ...errorsOf(bg)];
  check('no errors logged', errors.length === 0, errors.join(' | '));
}).catch((err) => check('smoke run', false, err.stack));
process.exitCode = failed ? 1 : 0;
