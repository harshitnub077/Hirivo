// Watches Hirivo work on a real, live form in real Chrome: the tab comes to the front, the card and the
// ring follow each answer, text is typed out, and Pause stops it. Submitting is off, with a made-up
// profile, no resume file and no AI key. Pictures go to the folder in SHOTS, if it is set.
// Usage: npm run build && npm run test:watch [-- <url>]
import fs from 'node:fs';
import { connect, sleep, until, withExtension } from './chrome.mjs';

const url = process.argv.slice(2).find((a) => a.startsWith('http')) || (await (await fetch('https://boards-api.greenhouse.io/v1/boards/gitlab/jobs')).json()).jobs[0].absolute_url;
const shots = process.env.SHOTS;
if (shots) fs.mkdirSync(shots, { recursive: true });
let failed = 0;
const check = (ok, name, detail = '') => (ok || failed++, console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`));

await withExtension(Number(process.env.PORT || 9391), async ({ page, put, rows, targets }) => {
  await put('settings', 'config', {
    setupDone: true, autoFillForms: true, userFullName: 'Test Student', userEmail: 'test.student@example.com', userPhone: '+91 90000 00000', preferredLocation: 'Bengaluru, Karnataka', country: 'India', authorizedCountries: 'India',
    degree: 'B.Tech, Computer Science', graduationYear: '2028', linkedinUrl: 'https://www.linkedin.com/in/example', githubUrl: 'https://github.com/example', userCollege: 'IIT Roorkee', willingToRelocate: 'yes',
  });
  const job = async (id, over = {}) => put('autopilot', id, { url, title: 'AI Intern', company: 'Example Co', status: 'working', solo: true, stage: 'Researching people', steps: [{ at: Date.now(), text: 'Read “AI Intern” at Example Co.', tone: 'ok' }, { at: Date.now(), text: 'Company site: example.com. No scam signs.', tone: 'ok' }], emailed: [], createdAt: Date.now(), updatedAt: Date.now(), ...over });
  const send = (m) => page.run(`chrome.runtime.sendMessage(${JSON.stringify(m)})`);
  await job('w1');
  await send({ action: 'AP_START', show: true });
  await send({ action: 'AP_OPEN', url, jobId: 'w1' });
  const row = async () => (await rows('autopilot')).find((r) => r.id === 'w1');
  const tabId = (await row()).watchTab;
  check((await page.run(`chrome.tabs.get(${tabId})`)).active, 'the application comes to the front after Start');
  const target = await until(async () => (await targets()).find((t) => t.type === 'page' && t.url.startsWith('https://')));
  const tab = await connect(target.webSocketDebuggerUrl);
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 1180, height: 780, deviceScaleFactor: 1, mobile: false });
  const card = () => tab.run(`document.getElementById('hirivo-fill-report')?.shadowRoot.querySelector('.card')?.innerText || ''`).catch(() => '');
  const shot = async (name) => shots && fs.writeFileSync(`${shots}/${name}.png`, Buffer.from((await tab.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  const early = await until(async () => /Write to hiring people/.test(await card()) && card()).catch(card);
  check(/Researching people/.test(early), 'the card says what happens before the form');
  check(!(await tab.run(`[...document.querySelectorAll('input[type=text],input[type=email]')].some((i) => i.value)`)), 'the form waits for its turn');
  await shot('1-research');

  await put('autopilot', 'w1', { stage: 'Filling in the application' });
  let result;
  const at = Date.now();
  const filling = send({ action: 'AP_APPLY', url, submit: false, keepTab: true, jobId: 'w1' }).then((r) => (result = r));
  const seen = { now: new Set(), ring: 0, partial: 0, panel: new Set() };
  for (let i = 0; !result && i < 600; i++) {
    const s = await tab.run(`({ now: (document.getElementById('hirivo-fill-report')?.shadowRoot.querySelector('li.now small')?.textContent || ''), ring: !!document.getElementById('hirivo-ring'), email: document.querySelector('input[type=email], #email')?.value || '' })`).catch(() => ({}));
    if (/^Now: /.test(s.now || '')) seen.now.add(s.now);
    if (s.ring) seen.ring++;
    if (s.email && !s.email.endsWith('.com')) seen.partial++;
    const p = (await row()).progress;
    if (p?.now) seen.panel.add(p.now);
    if (seen.now.size === 4 && !seen.shot) await shot('2-filling'), (seen.shot = 1);
    if (seen.now.size === 9 && seen.shot === 1) await shot('3-filling'), (seen.shot = 2);
    await sleep(60);
  }
  await filling;
  await shot('4-done');
  check(seen.now.size >= 4, 'the card names each question', `${seen.now.size} seen`);
  check(seen.ring > 5, 'the ring marks the field');
  check(seen.partial > 0, 'text is typed out');
  check(seen.panel.size >= 2, 'the side panel can follow it', `${seen.panel.size} updates`);
  check(result.filled >= 5 && result.status !== 'failed', 'the form is filled', `${result.filled} answers, ${Math.round((Date.now() - at) / 1000)} s, ${result.status}`);
  check(/Nothing has been submitted/.test(await card()), 'the card says nothing was submitted');

  // Another job, paused half-way from the card.
  await job('w2', { status: 'working', stage: 'Filling in the application' });
  await send({ action: 'AP_START', show: true });
  let second;
  const paused = send({ action: 'AP_APPLY', url: `${url}?second`, submit: false, keepTab: true, jobId: 'w2' }).then((r) => (second = r));
  const t2 = await until(async () => (await targets()).find((t) => t.type === 'page' && t.url.includes('?second')));
  const tab2 = await connect(t2.webSocketDebuggerUrl);
  await until(() => tab2.run(`!!document.getElementById('hirivo-ring')`).catch(() => false), 25000);
  await tab2.run(`[...document.getElementById('hirivo-fill-report').shadowRoot.querySelectorAll('.foot button')].find((b) => /Pause/.test(b.textContent)).click()`);
  await paused;
  check(second.status === 'paused', 'Pause on the card stops it at once', second.status);
  check(!(await rows('autopilot')).find((r) => r.id === 'w2').solo, 'a paused job may not act any more');
});
console.log(failed ? `\n${failed} failed` : '\nNothing was submitted.');
process.exit(failed ? 1 : 0);
