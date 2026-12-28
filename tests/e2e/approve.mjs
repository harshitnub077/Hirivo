// The whole way from "Apply for me" to the user's yes or no, in real Chrome, against pretend job sites
// served from this computer: every address resolves here, so nothing can reach a real company.
// Pictures go to the folder in SHOTS, if it is set. Usage: npm run build && npm run test:approve
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { connect, sleep, until, withExtension } from './chrome.mjs';

const shots = process.env.SHOTS;
if (shots) fs.mkdirSync(shots, { recursive: true });
let failed = 0;
const check = (ok, name, detail = '') => (ok || failed++, console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`));

// ---------- the pretend sites ----------
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hirivo-cert-'));
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=localhost', '-keyout', `${dir}/k.pem`, '-out', `${dir}/c.pem`], { stdio: 'ignore' });
const about = 'Acme Test builds search tools for libraries. You will build and evaluate retrieval pipelines in Python with a small team, and write up what you find. '.repeat(3);
const form = `<!doctype html><title>Acme Test - AI Intern</title><style>body{font:16px system-ui;max-width:640px;margin:40px auto}label{display:block;margin:18px 0 6px}input,textarea,select{width:100%;padding:10px;font:inherit}</style>
<h1>AI Intern</h1><form method="post" action="/sent"><label for="n">Full name *</label><input id="n" name="name" required><label for="e">Email *</label><input id="e" name="email" type="email" required>
<label for="cc">Country code</label><select id="cc" name="cc"><option value="">Select</option><option>Indonesia (+62)</option><option>India (+91)</option><option>Iran (+98)</option><option>Ireland (+353)</option></select>
<label for="p">Phone *</label><input id="p" name="phone" required><label for="c">Notice period</label><input id="c" name="notice">
<label for="h">How many hours a week can you work during term? *</label><input id="h" name="hours" required><p><button type="submit">Submit application</button></p></form>`;
const posting = `<h2 class="top-card-layout__title">AI Intern</h2><a class="topcard__org-name-link" href="https://www.linkedin.com/company/quill-test">Quill Test</a><span class="topcard__flavor--bullet">Remote</span><i class="apply-link-offsite"></i><div class="show-more-less-html__markup"><p>${about}</p></div>`;
const received = [];
const server = https.createServer({ key: fs.readFileSync(`${dir}/k.pem`), cert: fs.readFileSync(`${dir}/c.pem`) }, (req, res) => {
  const at = `${req.headers.host}${req.url}`;
  const say = (body, type = 'text/html') => (res.writeHead(200, { 'content-type': `${type}; charset=utf-8` }), res.end(body));
  if (req.method === 'POST' && /^jobs\.lever\.co\/sent/.test(at)) {
    let body = '';
    req.on('data', (d) => (body += d)).on('end', () => (received.push(new URLSearchParams(body)), say('<!doctype html><title>Sent</title><h1>Thank you for applying!</h1>')));
  } else if (/^jobs\.lever\.co\/acme-test\/\d/.test(at)) say(form);
  else if (/^api\.lever\.co\/v0\/postings\/acme-test\/\d/.test(at)) {
    const id = at.split('/').pop();
    say(JSON.stringify({ text: 'AI Intern', categories: { location: 'Remote' }, descriptionPlain: about, hostedUrl: `https://jobs.lever.co/acme-test/${id}`, applyUrl: `https://jobs.lever.co/acme-test/${id}`, createdAt: Date.now() }), 'application/json');
  } else if (/^www\.linkedin\.com\/jobs-guest\/jobs\/api\/jobPosting/.test(at)) say(posting);
  else if (/^www\.linkedin\.com\/jobs\/view/.test(at)) say(`<!doctype html><title>AI Intern | LinkedIn</title><a id="apply" style="font-size:40px" target="_blank" href="https://jobs.lever.co/acme-test/3">Apply</a>`);
  else (res.writeHead(404), res.end());
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));

await withExtension(Number(process.env.PORT || 9421), async ({ page, put, rows, targets }) => {
  await put('settings', 'config', {
    setupDone: true, autoFillForms: false, userFullName: 'Test Student', userEmail: 'test.student@example.com', userPhone: '9000000000', preferredLocation: 'India', noticePeriod: 'Immediately',
    autopilot: { enabled: false, sendEmails: false, linkedinNotes: false, peoplePerCompany: 1 },
  });
  const send = (m) => page.run(`chrome.runtime.sendMessage(${JSON.stringify(m)})`);
  const row = async (id) => (await rows('autopilot')).find((r) => r.id === id) || {};
  /** What "Apply for me" does while Hirivo is paused. */
  const applyForMe = async (id, url, company) => {
    await put('autopilot', id, { url, title: 'AI Intern', company, status: 'queued', solo: true, steps: [], emailed: [], createdAt: Date.now(), updatedAt: Date.now() });
    await send({ action: 'AP_START', show: true });
  };
  const open = async (part) => {
    const t = await until(async () => (await targets()).find((x) => x.type === 'page' && x.url.includes(part)), 40_000);
    const tab = await connect(t.webSocketDebuggerUrl);
    await tab.send('Emulation.setDeviceMetricsOverride', { width: 1100, height: 760, deviceScaleFactor: 1, mobile: false });
    const card = () => tab.run(`document.getElementById('hirivo-fill-report')?.shadowRoot.querySelector('.card')?.innerText || ''`).catch(() => '');
    /** A real mouse click, as the user makes it. */
    const click = async (find) => {
      const { x, y } = await tab.run(`(() => { const e = ${find}; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
      for (const type of ['mousePressed', 'mouseReleased']) await tab.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
    };
    const press = (label) => click(`[...document.getElementById('hirivo-fill-report').shadowRoot.querySelectorAll('button')].find((b) => b.textContent === ${JSON.stringify(label)})`);
    const type = async (sel, text) => {
      await click(`document.querySelector('${sel}')`);
      await tab.run(`document.querySelector('${sel}').select()`);
      await tab.send('Input.insertText', { text });
    };
    const value = (sel) => tab.run(`document.querySelector('${sel}').value`);
    const shot = async (name) => shots && fs.writeFileSync(`${shots}/${name}.png`, Buffer.from((await tab.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
    return { tab, card, press, type, value, shot };
  };

  // 1. A question only the user can answer, a correction, then yes.
  const one = 'jobs.lever.co/acme-test/1';
  await applyForMe(one, `https://${one}`, 'Acme Test');
  const a = await open('/acme-test/1');
  await until(async () => /Almost ready/.test(await a.card()), 60_000);
  await a.shot('1-almost-ready');
  check((await a.value('#n')) === 'Test Student', 'Apply for me opens the form and fills it in');
  check((await a.value('#cc')) === 'India (+91)' && (await a.value('#p')) === '9000000000', '+91 is picked for India, with the number beside it', `${await a.value('#cc')} ${await a.value('#p')}`);
  await a.press('Submit application');
  await sleep(1500);
  check(received.length === 0, 'it won’t submit while a required answer is missing');
  await a.type('#h', '20');
  await a.type('#c', '15 days');
  await a.press('Submit application');
  await until(() => received.length, 20_000).catch(() => undefined);
  check(received[0]?.get('hours') === '20' && received[0]?.get('notice') === '15 days', 'Submit sends exactly what is on the page', received[0]?.toString());
  await until(async () => (await row(one)).applied, 10_000).catch(() => undefined);
  check((await row(one)).status === 'done' && (await row(one)).applied, 'the job is marked as applied');
  await a.shot('2-submitted');

  // 2. The next form knows both answers. This time the user says no.
  const two = 'jobs.lever.co/acme-test/2';
  await applyForMe(two, `https://${two}`, 'Acme Test');
  const b = await open('/acme-test/2');
  await until(async () => /Ready to submit/.test(await b.card()), 60_000).catch(() => undefined);
  await b.shot('3-ready');
  check((await b.value('#h')) === '20' && (await b.value('#c')) === '15 days', 'the next form is filled with what the user typed', `${await b.value('#h')}, ${await b.value('#c')}`);
  await until(async () => (await row(two)).ready, 10_000).catch(() => undefined);
  check((await row(two)).ready && received.length === 1, 'it waits for a yes, with nothing sent');
  await b.press('Don’t submit');
  await until(async () => (await row(two)).declined, 5000).catch(() => undefined);
  check((await row(two)).status === 'skipped' && received.length === 1, 'No means no');
  await b.shot('4-declined');

  // 3. A LinkedIn job: the user presses Apply there, Hirivo goes on at the company's own form.
  const three = 'linkedin:4400000001';
  await applyForMe(three, 'https://www.linkedin.com/jobs/view/4400000001/', 'Quill Test');
  const li = await open('linkedin.com/jobs/view').catch(() => undefined);
  check(li, 'a LinkedIn job opens for the user to press Apply', (await row(three)).needs);
  if (li) {
    check(!(await li.card()), 'Hirivo shows and does nothing on LinkedIn');
    const { x, y } = await li.tab.run(`(() => { const r = document.getElementById('apply').getBoundingClientRect(); return { x: r.x + 20, y: r.y + 20 }; })()`);
    for (const type of ['mousePressed', 'mouseReleased']) await li.tab.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
    const c = await open('/acme-test/3');
    await until(async () => /Ready to submit/.test(await c.card()), 60_000).catch(() => undefined);
    check(/Ready to submit/.test(await c.card()) && (await c.value('#h')) === '20', 'Hirivo takes over on the company’s form and asks for a yes');
    await c.shot('5-from-linkedin');
  }
  check(received.length === 1, 'one yes, one application');
}, [`--host-resolver-rules=MAP * 127.0.0.1:${server.address().port}`, '--ignore-certificate-errors']).catch((err) => (failed++, console.log(`FAIL  ${err.message}`)));

server.closeAllConnections();
server.close();
fs.rmSync(dir, { recursive: true, force: true });
console.log(failed ? `\n${failed} failed` : '\nEverything stayed on this computer.');
process.exit(failed ? 1 : 0);
