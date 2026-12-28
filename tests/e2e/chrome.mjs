// Shared by the real-Chrome scripts here: starts a throwaway headless profile, loads dist/ into it and
// opens the panel in a tab. Nothing from the user's own Chrome is used.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const DIST = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../dist');
// Job sites turn away headless Chrome's own user agent; the extension searches from a normal browser.
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36';
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function until(fn, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await sleep(200);
  }
  throw new Error(`timed out: ${fn}`);
}
export async function connect(url) {
  const ws = new WebSocket(url);
  await new Promise((res, rej) => ((ws.onopen = res), (ws.onerror = rej)));
  let id = 0;
  const pending = new Map();
  const events = [];
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    const p = pending.get(m.id);
    if (!p) return void events.push(m);
    pending.delete(m.id);
    m.error ? p.rej(new Error(m.error.message)) : p.res(m.result);
  };
  const send = (method, params = {}) => new Promise((res, rej) => { pending.set(++id, { res, rej }); ws.send(JSON.stringify({ id, method, params })); });
  const run = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  return { send, run, events };
}
export const errorsOf = (c) => c.events
  .filter((e) => e.method === 'Runtime.exceptionThrown' || (e.method === 'Runtime.consoleAPICalled' && e.params.type === 'error'))
  .map((e) => e.params.exceptionDetails?.exception?.description || e.params.args.map((a) => a.value ?? a.description).join(' '));

/** Runs `fn` against the loaded extension, then removes the profile. */
export async function withExtension(port, fn, switches = []) {
  const CHROME = process.env.CHROME_PATH || ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'].find((p) => fs.existsSync(p));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'hirivo-chrome-'));
  const chrome = spawn(CHROME, ['--headless=new', '--disable-blink-features=AutomationControlled', `--user-agent=${UA}`, `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--no-first-run', '--enable-unsafe-extension-debugging', '--window-size=420,900', ...(process.env.CI ? ['--no-sandbox'] : []), ...switches, 'about:blank'], { stdio: 'ignore' });
  const targets = () => fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json(), () => []);
  try {
    const version = await until(() => fetch(`http://127.0.0.1:${port}/json/version`).then((r) => r.json(), () => null));
    const browser = await connect(version.webSocketDebuggerUrl);
    const { id } = await browser.send('Extensions.loadUnpacked', { path: DIST });
    const sw = await until(async () => (await targets()).find((t) => t.type === 'service_worker' && t.url.includes(id)));
    const bg = await connect(sw.webSocketDebuggerUrl);
    await bg.send('Runtime.enable');
    await until(() => bg.run(`typeof chrome !== 'undefined' && !!chrome.runtime?.getManifest`).catch(() => false));
    const page = await connect((await targets()).find((t) => t.type === 'page').webSocketDebuggerUrl);
    await page.send('Runtime.enable');
    await page.send('Page.enable');
    await page.send('Page.navigate', { url: `chrome-extension://${id}/sidepanel.html` });
    const text = () => page.run('document.body.innerText').catch(() => '');
    const click = (sel, label) => page.run(`(() => { const e = [...document.querySelectorAll(${JSON.stringify(sel)})].find((x) => x.offsetParent && (x.innerText + (x.ariaLabel || '')).includes(${JSON.stringify(label)})); if (!e) throw new Error('no ' + ${JSON.stringify(label)}); e.click(); })()`);
    /** Every row of a table in Hirivo's database. */
    const rows = (store) => page.run(`new Promise((res, rej) => { const r = indexedDB.open('HirivoDB'); r.onerror = rej; r.onsuccess = () => { const q = r.result.transaction('${store}').objectStore('${store}').getAll(); q.onsuccess = () => (r.result.close(), res(q.result)); }; })`);
    /** Adds to, or replaces, one row. */
    const put = (store, key, patch) => page.run(`new Promise((res, rej) => { const r = indexedDB.open('HirivoDB'); r.onerror = rej; r.onsuccess = () => { const s = r.result.transaction('${store}', 'readwrite').objectStore('${store}'); const q = s.get('${key}'); q.onsuccess = () => { s.put({ ...(q.result || { id: '${key}' }), ...${JSON.stringify(patch)} }).onsuccess = () => (r.result.close(), res(true)); }; }; })`);
    await until(async () => (await text()).length > 20);
    await fn({ page, bg, text, click, rows, put, targets });
  } finally {
    const exited = new Promise((r) => chrome.once('exit', r));
    chrome.kill();
    await exited;
    // Chrome's helper processes can still be writing here for a moment. A temp folder that stays
    // behind is not a failed check.
    try {
      fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch (err) {
      console.warn(`   could not remove ${profile}: ${err.code}`);
    }
  }
}
