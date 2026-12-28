// Offscreen document: Autopilot's research and writing need DOMParser, which the background worker
// lacks. Tabs, Gmail and notifications are asked of the background worker by message.
import { runQueue, type ApplyReport, type AutopilotHost } from '../services/autopilot/run';
import type { JobSource } from '../db';
import type { ExtractedJobData } from '../content/extractJob';
import { browserSearchHost } from '../services/discover/host';
import { runSearch } from '../services/discover/session';

function ask<T>(message: Record<string, unknown>): Promise<T> {
  return new Promise((resolve, reject) =>
    chrome.runtime.sendMessage(message, (r) => {
      if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
      else if (r?.error) reject(new Error(r.error));
      else resolve(r as T);
    })
  );
}

const host: AutopilotHost = {
  readPage: (url) => ask<{ page: ExtractedJobData | null }>({ action: 'AP_READ_PAGE', url }).then((r) => r.page),
  sendEmail: (m) => ask<{ draftId: string; threadId: string }>({ action: 'AP_SEND', ...m }),
  apply: (url, submit, keepTab = true, jobId) => ask<ApplyReport>({ action: 'AP_APPLY', url, submit, keepTab, jobId }),
  open: (url, jobId) => ask({ action: 'AP_OPEN', url, jobId }).then(() => undefined),
  portal: (jobId) => ask<{ opened?: boolean }>({ action: 'AP_PORTAL', jobId }).then((r) => Boolean(r?.opened)),
  close: (jobId) => ask({ action: 'AP_CLOSE', jobId }).then(() => undefined),
  notify: (title, message, jobId) => ask({ action: 'AP_NOTIFY', title, message, jobId }).then(() => undefined),
  canReadAnySite: () => ask<{ ok: boolean }>({ action: 'AP_CAN_READ' }).then((r) => Boolean(r?.ok)),
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
};

type Reason = 'alert' | 'daily' | 'user';
async function search(reason: Reason, only?: JobSource) {
  try {
    const r = await runSearch(browserSearchHost(), only);
    if (!r) return; // one is already running
    await chrome.runtime.sendMessage({ action: 'SEARCH_DONE', reason, ...r }).catch(() => undefined);
    if (r.handedOver.length) runQueue(host);
  } catch {
    if (reason === 'daily') await chrome.runtime.sendMessage({ action: 'SEARCH_DONE', reason, newTopMatches: [] }).catch(() => undefined);
  }
}

chrome.runtime.onMessage.addListener((m) => {
  if (m?.target === 'offscreen' && m.action === 'AP_RUN') runQueue(host);
  if (m?.target === 'offscreen' && m.action === 'SEARCH_RUN') search(m.reason, m.only);
  return false;
});
runQueue(host);
