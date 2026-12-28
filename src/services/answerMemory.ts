// "Each question is asked only once": what the user types on a form for a question Hirivo left
// them is kept on this computer and used when another form asks the same. The content script
// decides what may be kept (never personal, private or job-specific answers); this stores it.
import { db, type AnswerMemory, type OpenAsk } from '../db';
import { getSettings, patchSettings } from '../db/settings';
import type { ProfileField, SavedAnswer } from '../content/profileTypes';

export const answerId = (label: string) => label.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().slice(0, 200);

const EXAMPLES = 12;
export async function rememberAnswers(answers: SavedAnswer[], now = Date.now()): Promise<number> {
  const rows = answers.flatMap(({ label, value, corrected, field, example }): AnswerMemory[] => {
    const words = answerId(String(label || ''));
    const empty = ![value].flat().join('').trim();
    const id = example ? `example ${answerId(String(example))} ${words}`.slice(0, 260) : words;
    return words && !empty ? [{ id, label: String(label).trim().slice(0, 300), value, savedAt: now, ...(corrected ? { corrected } : {}), ...(field ? { field } : {}), ...(example ? { example: String(example).slice(0, 100) } : {}) }] : [];
  });
  await db.answers.bulkPut(rows.slice(0, 60));
  await learnProfile(rows);
  const old = (await db.answers.filter((a) => !!a.example).toArray()).sort((a, b) => b.savedAt - a.savedAt).slice(EXAMPLES);
  if (old.length) await db.answers.bulkDelete(old.map((a) => a.id));
  return rows.length;
}

const FIELDS: ProfileField[] = ['userPhone', 'preferredLocation', 'linkedinUrl', 'githubUrl', 'portfolioUrl', 'currentCompany', 'currentTitle', 'userCollege', 'major', 'graduationYear', 'cgpa', 'tenthPercent', 'twelfthPercent', 'noticePeriod', 'currentCtc', 'expectedCtc', 'expectedStipend', 'earliestStart', 'postalCode', 'address'];
/** A detail the profile didn't have goes in there too, so every wording of the question is answered next time. What the user saved is never changed. */
async function learnProfile(rows: AnswerMemory[]) {
  const settings = await getSettings();
  const learned = rows.filter((r) => r.field && FIELDS.includes(r.field) && typeof r.value === 'string' && !settings[r.field] && !r.example);
  if (learned.length) await patchSettings(Object.fromEntries(learned.map((r) => [r.field!, String(r.value).trim().slice(0, 300)])));
}

/** The user's own long answers, newest first: how they write, for the AI to sound like them. */
export async function ownWriting(): Promise<AnswerMemory[]> {
  return (await db.answers.orderBy('savedAt').reverse().toArray()).filter((a) => typeof a.value === 'string' && a.value.length >= 80);
}

/** Newest first, so a corrected answer wins over an older, similarly worded one. */
export const savedAnswers = async (): Promise<SavedAnswer[]> => (await db.answers.orderBy('savedAt').reverse().toArray()).filter((a) => !a.example).map(({ label, value, corrected }) => ({ label, value, corrected }));

// ---------- questions holding up applications ----------

export interface HeldUp extends OpenAsk {
  id: string;
  companies: string[]; // whose application is waiting for this answer
}

/** Each question an application is waiting on, once, with the most waited-for first. */
export async function openQuestions(): Promise<HeldUp[]> {
  const known = new Set(await db.answers.toCollection().primaryKeys());
  const out = new Map<string, HeldUp>();
  for (const job of await db.autopilot.where('status').equals('needs-you').toArray()) {
    for (const ask of job.asks || []) {
      const id = answerId(ask.label);
      if (known.has(id)) continue;
      const row = out.get(id) || { ...ask, id, companies: [] };
      if (!row.companies.includes(job.company)) row.companies.push(job.company);
      out.set(id, row);
    }
  }
  return [...out.values()].sort((a, b) => b.companies.length - a.companies.length);
}

/**
 * Puts applications back in the queue once every question they waited for has an answer. `except` is
 * the one the user has open: they are finishing it themselves, and it must not be sent twice.
 */
export async function resumeAnswered(except?: string): Promise<number> {
  const known = new Set(await db.answers.toCollection().primaryKeys());
  let resumed = 0;
  for (const job of await db.autopilot.where('status').equals('needs-you').toArray()) {
    if (job.id === except || job.applied || job.tabId || !job.asksOnly || !job.asks?.length || !job.asks.every((a) => known.has(answerId(a.label)))) continue;
    await db.autopilot.update(job.id, { status: 'queued', needs: undefined, asks: [], asksOnly: false, updatedAt: Date.now(), steps: [...job.steps, { at: Date.now(), text: 'You answered what was missing, so Hirivo is finishing it.', tone: 'ok' as const }].slice(-40) });
    resumed++;
  }
  return resumed;
}
