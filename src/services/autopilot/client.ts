// Side-panel side of Autopilot: hand jobs over and wake the runner.
import { getSettings } from '../../db/settings';
import { enqueue, pauseAll } from './queue';

export async function handToAutopilot(jobs: { url: string; title: string; company: string }[], opts: { force?: boolean; auto?: boolean } = {}) {
  const solo = !(await getSettings()).autopilot?.enabled;
  const added = await enqueue(jobs, { ...opts, solo });
  await startAutopilot(true);
  return added;
}

/** Wakes the runner in the offscreen document. */
export async function startAutopilot(show = false) {
  await tell({ action: 'AP_START', show });
}

const tell = async (message: Record<string, unknown>) => {
  if (typeof chrome !== 'undefined' && chrome.runtime?.id) return chrome.runtime.sendMessage(message).catch(() => undefined);
};

/** Pause everything, including the job in hand: checked before each email and each Submit. */
export async function pauseAutopilot() {
  await pauseAll();
  await tell({ action: 'AP_PAUSED' });
}

/** Brings the tab Hirivo is working in to the front. */
export const watchWork = (tabId: number) => tell({ action: 'AP_WATCH', tabId });

/** Opens an application that needs the user, filled in again as far as Hirivo can, without submitting. */
export const finishForm = (jobId: string) => tell({ action: 'AP_FINISH', jobId });

/** One-time grant: read any website (company sites, careers pages, job pages). */
export async function allowAnySite(): Promise<boolean> {
  if (typeof chrome === 'undefined' || !chrome.permissions) return false;
  return chrome.permissions.request({ origins: ['https://*/*'] }).catch(() => false);
}

export async function canReadAnySite(): Promise<boolean> {
  if (typeof chrome === 'undefined' || !chrome.permissions) return false;
  return chrome.permissions.contains({ origins: ['https://*/*'] }).catch(() => false);
}
