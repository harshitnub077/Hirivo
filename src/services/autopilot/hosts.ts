// Where Hirivo may fill in an application. No imports, so the background worker can use it too.

/** Hiring systems whose forms the content script knows, open to it without any extra permission. */
export const FORM_HOSTS =
  /(^|\.)(greenhouse\.io|lever\.co|ashbyhq\.com|workable\.com|myworkdayjobs\.com|smartrecruiters\.com|icims\.com|recruitee\.com|teamtailor\.com|jobs\.personio\.(?:de|com)|bamboohr\.com|keka\.com|darwinbox\.in|zohorecruit\.(com|in)|freshteam\.com)$/;

// Job portals: read (LinkedIn logged-out only), never applied on. The company's own board is used
// when the same job is there.
const PORTALS: [RegExp, string][] = [
  [/(^|\.)linkedin\.com$/, 'LinkedIn'],
  [/(^|\.)naukri\.com$/, 'Naukri'],
  [/(^|\.)indeed\.com$/, 'Indeed'],
  [/(^|\.)internshala\.com$/, 'Internshala'],
  [/(^|\.)unstop\.com$/, 'Unstop'],
  [/(^|\.)(foundit\.in|wellfound\.com|instahyre\.com|cutshort\.io)$/, 'the job site'],
];
const hostOf = (url: string) => {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' ? u.hostname : undefined;
  } catch {
    return undefined;
  }
};
export const portalOf = (url: string) => {
  const h = hostOf(url);
  return h && PORTALS.find(([re]) => re.test(h))?.[1];
};
/** Pages that are not a company's form, however the link was found. */
const NOT_FORMS = /(^|\.)(google\.[a-z.]+|forms\.gle|facebook\.com|instagram\.com|twitter\.com|x\.com|t\.me|telegram\.(?:me|org)|wa\.me|whatsapp\.com|youtube\.com|github\.com|medium\.com)$/;

/** May Hirivo fill in the application at this address? Any company's own form once the user allowed websites; never a portal. */
export function canApplyAt(url: string, anySite: boolean): boolean {
  const h = hostOf(url);
  if (!h || portalOf(url) || NOT_FORMS.test(h)) return false;
  return FORM_HOSTS.test(h) || anySite;
}
/** The hiring systems whose applications finish without an account, so Hirivo can go start to finish. */
export const NO_ACCOUNT_FORM = /(^|\.)(greenhouse\.io|lever\.co|ashbyhq\.com|workable\.com|recruitee\.com|smartrecruiters\.com|teamtailor\.com|jobs\.personio\.(?:de|com)|bamboohr\.com)$/;
export const finishesAlone = (url: string) => NO_ACCOUNT_FORM.test(hostOf(url) || '');
