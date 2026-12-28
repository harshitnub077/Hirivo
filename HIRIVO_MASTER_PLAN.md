# Hirivo Master Plan

**Hirivo is the job-search co-pilot that never lies to you.** It tells you if a job is real, whether you honestly fit, who to message, and what to say. Then it reminds you to follow up. It's free, private, and safe for your LinkedIn account.

Positioning line: *"Five real jobs a day, the right person to message, and a message that sounds like you."*

This file is the single source of truth for anyone building Hirivo: you, Antigravity, or Claude. Read **Rules for every builder** before changing code.

---

## 1. Rules for every builder (non-negotiable)

1. **No fake data, ever.** Never hardcode scores, "verified" badges, company lists, people, emails, or resume facts. If Hirivo doesn't know something, the UI says so. (v1 shipped a hardcoded "Radar" that gave every company a 95/100 trust score and guessed CEO emails. It has been removed. Don't bring it back.)
2. **Never automate LinkedIn.** No auto-click, auto-connect, auto-message or auto-apply. No content script that runs on `linkedin.com` by itself. Hirivo reads the open page only when the user presses a button that says so, through `chrome.scripting.executeScript`. It doesn't add `web_accessible_resources` and doesn't inject UI into LinkedIn. For a job whose form only LinkedIn knows, Hirivo opens the posting, the user presses Apply, and Hirivo goes on in the company's tab that opens (`openPortal` in `background/index.ts`).
3. **The user presses Send and Submit, unless they turned on Automation.** By default emails open as prefilled Gmail compose windows and forms are filled but not submitted. Automation (called `autopilot` in code; opt-in, decided by the owner in October 2026) sends and submits for the jobs the user hands it or lets it take, and only within these limits: verified addresses only (listed on the company site, the user's own export, the listed inbox; never guesses), no sentence the resume doesn't back, the daily email cap, no agreement accepted except the two routine ones (a privacy notice, "my answers are true") and only with the user's standing permission (`acceptRoutine`, off by default, decided in December 2026), no CAPTCHA or sign-in touched, Submit pressed at most twice per application and the second time only after a refused answer was changed, no answer written by AI where the employer asks for none, never LinkedIn, every action logged in the Tracker, at most 100 companies a day. It writes only to founders and hiring people (decided by the owner in December 2026), or the hiring inbox when none has an address. Its work stays visible and stoppable: one work tab with a card and a ring (`src/content/card.ts`, `show.ts`), the user's yes on the card before every Submit (decided by the owner in December 2026; `autoSubmit` turns that off and leaves a five-second countdown), and Pause, which is checked again before every email, form and Submit. While paused, only a job the user hands over by name (`solo`) may run.
4. **Every claim is backed by a resume fact.** Drafts cite `[FACT-xx]`, and `checkGrounding()` flags any claim without a citation. Citations are stripped before anything leaves the browser.
5. **Business emails only.** Never look up personal emails or phone numbers. Label guessed addresses as guesses.
6. **Local-first.** All data lives in IndexedDB (`HirivoDB`). There is no Hirivo server. AI calls go straight from the browser to the provider the user picked, using the user's own key.
7. **No hardcoded model IDs in calls.** Use `pickModel(provider, key, role)` from `src/llm/registry.ts`. To change a model, edit the preference lists there.
8. **Free resources only**: Groq, Gemini and OpenRouter free tiers, Chrome's built-in Gemini Nano, and public ATS feeds, RDAP and DNS-over-HTTPS.
9. **Job sources: public listings, read from the user's own browser, within their limits.** Searches run in the user's Chrome on their own connection, paced (at most 2 background tabs, a few seconds between pages, a handful of pages per site per run), and stop for that site when it shows a check or a block. LinkedIn is read only logged-out (`credentials: 'omit'`); Hirivo never acts on LinkedIn. Every listing links back to its source.
10. **Design system only.** Use the tokens and classes in `src/sidepanel/styles/globals.css`, with no new colours, gradients or glassmorphism. Inline styles are for one-off spacing only.

---

## 2. Brand

| Item | Decision |
|---|---|
| Name | **hirivo** (always lowercase in the wordmark) |
| Mark | The **Verified "h"**: a check mark that is also the stem of an italic h. Green tick, ink shoulder. |
| Files | `public/brand/`: `hirivo-mark.svg`, `-dark`, `-mono`, `hirivo-icon.svg` (app tile), `hirivo-icon-small.svg` (heavier stroke for 16–32 px), `hirivo-wordmark.svg`, `-dark` (outlined, no font needed) |
| Icons | `npm run generate-icons` renders `public/icons/*.png` and `store/promo-small-440x280.png` from the SVGs |
| Type | **Inter** with optical sizing (everything; tabular figures for numbers). Bundled locally via `@fontsource-variable`, never loaded from Google Fonts. |
| Theme | **Dark-first** (graphite with a faint green undertone), light and "match system" as opt-in themes in Settings → App and privacy |
| Colour (dark, default) | paper `#0B0E0D`, surface `#121715`, surface-2 `#171D1A`, well (inputs) `#0E1211`, line `#222B27`, ink `#E6ECE8`, ink-2 `#B9C4BE`, muted `#8D9A93`, **jade `#4BC994`** (verified / primary), caution `#E9B44C`, risk `#F07A66`. Lowest text contrast 5.29:1 |
| Colour (light) | paper `#F5F6F3`, surface `#FFFFFF`, ink `#0F1412`, muted `#5F6B65`, **green `#0A714B`**, caution `#9A5A00`, risk `#B42318`. Lowest text contrast 4.55:1 |
| Rules | One accent only; no gradients, glass, glow or neon; no eyebrow labels or section numbers; icons from Lucide only (no emoji or ✓ glyphs); selection, caret, scrollbars and focus rings themed; motion = one staggered verdict reveal, from a visible state |
| Voice | Plain, direct, kind. Say "skip this one for now", not "DO NOT APPLY". Never hype. |

**Signature UI element:** the Verdict Strip on every job, four pills that answer "should I bother?" at a glance:
`Real · Fit · People · Safety`

---

## 3. What exists today (v4.3.0)

Rows from before v4.0 name the old screens: Now is a job's own page, Radar is Matches, Pipeline is the Tracker, You is Settings, and Autopilot is Automation.

| Area | Status | Where |
|---|---|---|
| v4.0 One flow: Home / Matches / Tracker, a page per job, Settings behind the gear, four-step Setup. One row and one next step per job. Research, critique and rules in `docs/REDESIGN_PLAN.md` | Done | `src/sidepanel/App.tsx`, `views/*`, `src/services/tracker.ts` |
| v4.0 Hiring-only outreach: poster, founder, hiring manager, recruiter, people you know, else the inbox; people and inboxes named in the job description; emails written from the job description and the user's own search | Done; checked with unit tests, not yet with a live AI key | `multiOutreach.ts`, `wanted.ts`, `contacts/posting.ts`, `proofWriter.ts` |
| v4.0 Student search: starting points (AI/ML, web, data, marketing), LinkedIn remote-only fix, new postings screened for fakes before anything is handed over, up to 100 companies a day | Done | `discover/presets.ts`, `discover/screen.ts`, `autopilot/auto.ts` |
| v4.0 One shared search in the offscreen document: Start begins it, every screen shows its progress, results are saved as each site answers, a failed site keeps its earlier jobs; LinkedIn asked under up to eight role names, one wait then stop on a rate limit | Done; run live in Chrome | `discover/session.ts`, `sources/linkedin.ts`, `tests/e2e/search.mjs` |
| v4.0 LinkedIn first: matches and Automation take LinkedIn jobs before other sites, or LinkedIn only; the poster, company page details and the company's hiring posts read from public signed-out pages (15 companies a search, weekly cache); a LinkedIn-only retry after 30 minutes when it limits requests | Done; run live in Chrome | `services/linkedinCompany.ts`, `discover/screen.ts`, `views/LeadDetails.tsx` |
| v4.0 Connections: the user's LinkedIn export (zip or CSV) filtered to founders, HR, managers and people where there is an opening, a message each, sent by the user, tracked for replies | Done; not yet tried with a real export | `services/network.ts`, `views/ConnectionsView.tsx` |
| v4.2 Whole-form filling: every step, questions that appear later, shadow DOM, same-site frames, ARIA widgets, rich text, dates; one correction round when the form refuses; from a job page to its form; any company site once websites are allowed | Done; filled live on Greenhouse, Lever, Ashby, Workable, SmartRecruiters, Teamtailor and Personio without submitting. No real application has been submitted from a test | `content/formEngine.ts`, `content/fillRun.ts`, `tests/e2e/forms.mjs` |
| v4.2 Written answers: facts chosen per question, whole job description, checked for unsupported claims and machine-sounding habits, one rewrite; cover letter as a file | Done; checked with unit tests, not yet with a live AI key | `formAnswers.ts`, `humanTone.ts` |
| v4.2 Each question asked once: answers kept, reused, edited in Settings; questions holding up applications answered on Home | Done | `answerMemory.ts`, `views/OpenQuestions.tsx`, `views/SavedAnswers.tsx` |
| v4.3 The user's yes or no before every Submit; filled forms wait in their tabs, at most eight | Done; tested on pretend sites | `content/index.ts`, `content/card.ts`, `autopilot/queue.ts`, `tests/e2e/approve.mjs` |
| v4.3 Learning from the user: corrections, missing profile details, writing samples | Done | `answerMemory.ts`, `fillRun.ts` (`answersToRemember`) |
| v4.3 LinkedIn to the company's own form: eight hiring systems, careers pages, hand-off when the user presses Apply | Done; the search was run on 18 live postings and found 3 | `autopilot/resolve.ts`, `background/index.ts` |
| v4.2 Visible work: live steps on the page, Watch, Pause that stops the job in hand, one-off jobs while paused, Finish refills the form | Done; run live without submitting | `content/card.ts`, `content/show.ts`, `autopilot/queue.ts`, `background/index.ts`, `tests/e2e/watch.mjs` |
| v4.2 Connections messages per job: what the posting needs, related resume lines only, two lengths | Done; tried on about 60 real postings | `services/jobNeed.ts`, `services/networkMessages.ts` |
| v4.2 Company boards learned from every link (eight hiring systems, 388 to start), seven small remote-job feeds, posts and articles | Done; run live | `companyBoards.ts`, `boardSeeds.json`, `sources/feeds.ts`, `sources/web.ts` |
| v4.1 Search engine: other names for a role, internships and jobs asked for separately and filtered, scores from the full posting, looser duplicate matching, learning from saves and dismissals, a time limit per site | Done | `discover/roles.ts`, `discover/rank.ts`, `discover/taste.ts`, `views/KindFilter.tsx` |
| v4.1 Look: Inter, sections as one surface with rows, letter tiles, a match dial, Undo for hiding and saving, search progress | Done | `styles/globals.css`, `ui.tsx`, `toast.tsx`, `DESIGN.md` |
| v4.1 Connections: several messages per person, email from the user's Gmail, jobs read from an open LinkedIn page (its file dropped them on 2026-12-20) | Done; not yet tried on the live LinkedIn pages or with a real Gmail send | `services/networkMessages.ts`, `services/networkEmail.ts`, `services/contacts/ownConnections.ts` |
| v4.0 LinkedIn hiring posts read on click from the page the user has open | Done; checked on sample HTML only, needs a check on a real post search | `contacts/linkedinPosts.ts`, `sidepanel/page.ts` |
| Analyze on click (JSON-LD JobPosting first, then LinkedIn, Naukri, generic), per-site permission prompt for unknown career sites | Done | `src/content/extractJob.ts`, `src/sidepanel/page.ts` |
| Ghost-job check against the company's real Greenhouse/Lever/Ashby board, using real posting dates | Done | `src/services/ghostJobShield.ts`, `atsFeeds.ts` |
| Company legitimacy: RDAP domain age, MX records | Done (existing) | `src/services/legitimacyScorer.ts` |
| Fit v2: requirements extracted, each matched to one resume fact, score computed in code (musts ×2, nice ×1); guards against invented requirements, fake fact ids and missing years; evidence table in the UI | Done (Phase B) | `src/services/fitAdvisor.ts`, `views/FitPanel.tsx` |
| Proof Sprint | Removed in v2.12 (v3 focus: finding and applying) | |
| Proof-linked writer, grounding re-checked on every edit, cliché linter with India-specific rules | Done | `proofWriter.ts`, `phraseLinter.ts`, `views/WritePanel.tsx` |
| Warm path from the LinkedIn `Connections.csv` export; email-pattern guesses (labelled) | Done | `warmPathMatcher.ts`, `views/PeoplePanel.tsx` |
| Send via prefilled Gmail compose (no OAuth); LinkedIn note copy and log | Done | `src/services/outreach.ts` |
| Follow-ups on day 4 and day 9, notifications, toolbar badge, daily cap | Done | `src/background/index.ts`, `views/PipelineView.tsx` |
| Watchlist Radar: real ATS feeds, Early-Bird alerts every 6 h, hiring pulse, live-checked seed list | Done | `src/services/watchlist.ts`, `scripts/verify-seeds.js` |
| LLM router: Groq → Gemini → OpenRouter → Gemini Nano, model registry, cache, daily usage | Done | `src/llm/*` |
| Autofill on Greenhouse/Lever/Ashby/Workable (empty fields stay empty) | Done | `src/content/index.ts`, `formAutofill.ts` |
| Export data, delete everything | Done | `views/YouView.tsx` |
| Resume upload (PDF via pdf.js, DOCX via fflate, TXT): fills profile, keeps only traceable facts, suggests roles; first-run step | Done | `src/services/resumeImport.ts`, `views/ResumeImport.tsx` |
| Discover: Remotive, Remote OK, Himalayas, Jobicy, Arbeitnow, HN Who is hiring, YC hiring startups (board finder), watchlist; ranking with reasons; small-teams filter; India-first location | Done | `src/services/discover/*`, `views/DiscoverPanel.tsx` |
| Save visible jobs from LinkedIn/Naukri/Indeed/JSON-LD search pages (on click only) | Done | `src/content/extractJobList.ts` |
| Apply flow: auto-fill ATS forms on open, attach resume file, detect confirmation, mark applied | Done | `src/content/index.ts`, `src/content/formFill.ts` |
| Scam Shield: fees, OTP/bank requests, task-job wording, extreme pay, personal recruiter emails, chat-app-only contact, pressure tactics; quoted reasons; feeds the Safety pill | Done (Phase A) | `src/services/scamShield.ts` |
| Repost fingerprint: SHA-256 of normalised description in `fingerprints` (schema v5); same-site reposts and re-dated listings | Done (Phase A) | `src/services/repostFingerprint.ts` |
| Contact ladder: people you know → staff on the company site (investors/testimonials filtered, ranked by closeness to hiring) → GitHub org members → careers inbox; every contact has a why; alumni search the user runs | Done (Phase C) | `src/services/contactLadder.ts`, `src/services/contacts/*`, `views/PeoplePanel.tsx` |
| Hook Finder: blog feed, GitHub releases, HN, Google News; only linked hooks under 90 days | Done (Phase C) | `src/services/hookFinder.ts`, `views/WritePanel.tsx` |
| Resume keyword match (deterministic), Answers tab (application questions and cover letters, fact-checked), autofill on 13 ATS incl. Workday and Indian ATS, data import, post-apply nudge, progressive Discover, Getting started, Alt+H | Done (audit) | `keywordMatch.ts`, `answerWriter.ts`, `views/AnswerPanel.tsx`, `content/formFill.ts` |
| Honest per-job resume tailoring: reorder by what the job needs, AI rewording checked line by line (no new figures, tools, names, ownership, puffery or padding; failing rewrites keep the user's words with the reason), keyword gaps reported not added, .docx/Markdown/text export | Done | `src/services/resumeTailor.ts`, `resumeExport.ts`, `views/ResumePanel.tsx` |
| Daily 5: 8:00 local shortlist from Discover + analyzed jobs, ranked by fit, freshness, warm path; never a Doubtful or Risky role (shared verdict logic with the Verdict Strip); max 2 per company; one notification | Done (Phase E) | `src/services/daily5.ts`, `services/verdicts.ts`, `views/Daily5Card.tsx` |
| Interview Pack | Removed in v2.12 ("Got a reply" still stops follow-ups) | |
| v3 M1 Search: one saved search (internship/job/both, city + 10–100 km radius or India or remote, posted within 1–30 days, work mode, experience, minimum ₹/month); LinkedIn guest search, Naukri and Indeed (background tab), Internshala and Unstop; posted time, distance and internship labels; dedupe across sites by company + title + city; per-site health with blocks shown; search every 2 h with notifications | Done (v2.12) | `src/services/discover/sources/*`, `discover/geo.ts`, `discover/rank.ts`, `views/SearchCard.tsx`, `tests/unit/sources.test.ts` |
| v3 M2 People: YC founders (company's YC page, matched by website), people from a LinkedIn people search the user opens and reads (current staff only), email format learned from real addresses at the domain (site, export, public GitHub commits) and confirmed only with agreement + MX; Autopilot emails listed, exported and format-confirmed addresses; LinkedIn notes ≤200 characters from resume facts, saved in Pipeline for the user to send (60-day no-repeat, monthly free-note warning). Search-engine LinkedIn discovery was tested live and dropped: Google ignores `site:` and hides result links, Bing and DuckDuckGo show checks | Done (v2.13) | `src/services/people/*`, `contacts/linkedinPeople.ts`, `views/LinkedInTasks.tsx`, `tests/unit/people.test.ts` |
| Fill: every common question answered from the profile, the resume or the job: durations matched across forms ("30 days" ↔ "1 month" ↔ "Within 30 days"), unit-aware boxes (in days, in LPA, per annum), campus fields (branch, CGPA from the resume, year of study from the graduation year, 10th/12th, qualification level), city/state/PIN/address/dial code, office days and hybrid weeks from the job's city and the user's radius or relocation, sponsorship from the job's saved location, "how did you hear" from the source or the company's own site; probe of 31 real questions went from 11 to 27 handled | Done (v2.14) | `content/formEngine.ts`, `services/formAutofill.ts`, `tests/unit/formScenarios.test.ts` |
| v3 M4 Loop: "Apply automatically to new matches" (each search hands new jobs ≥ the minimum score to Autopilot, best first, ≤2 roles per company a week, optional daily limit, never a job the user acted on); portal jobs (LinkedIn, Naukri, Indeed, Internshala, Unstop) matched to the company's own Greenhouse/Lever/Ashby posting and applied there, else research + emails + LinkedIn notes and the portal's Apply left to the user; LinkedIn read logged-out (guest job page); 1-3 minutes between applications; automatic runs notify once per search and close their tabs | Done (v3.0) | `services/autopilot/auto.ts`, `autopilot/resolve.ts`, `autopilot/run.ts`, `tests/unit/autoApply.test.ts` |
| UI redesign: the category standard for dark tools at Linear / Raycast / Vercel-Geist craft. Hairline-split full-bleed sections instead of a card stack; a one-piece verdict instrument; one jade primary per view; underline sub-tabs and a bottom nav with sliding indicators; tabular mono figures; a two-step Lucide scale; 140/200ms ease-out-expo motion with count-up, check-draw and staggered rows, all off under reduced motion; Radar leads with the ranked list (the search folds to one line); light theme tuned separately. Recorded in DESIGN.md and .impeccable/design.json | Done (v3.1) | `src/sidepanel/styles/globals.css`, `ui.tsx`, `DESIGN.md` |
| Portal apply on Naukri and Internshala (logged-in sessions) | Deferred by the owner (Oct 2026): needs the owner's sign-in to capture the apply forms | |
| Gmail power mode (optional, user's own OAuth client): code + PKCE via launchWebAuthFlow, real drafts, follow-ups in-thread, replies detected every 3 h or on Check now, follow-ups stop on reply; permissions requested only on Connect | Done (Phase F) | `src/services/gmail.ts`, `views/GmailSection.tsx` |
| Dark-first redesign with light/system themes | Done | `src/sidepanel/styles/globals.css`, `views/YouView.tsx` |
| Store launch kit: listing with every permission justified, data-use answers, privacy policy, four 1280×800 screenshots rendered from the demo panel; a unit test fails if any manifest permission is unused in code or missing from the listing | Done (Phase G) | `CHROMEWEBSTORE.md`, `docs/privacy.md`, `scripts/store-screenshots.js`, `tests/unit/manifest.test.ts` |
| Code review (v2.9.1): job boards and careers subdomains no longer checked as the employer's domain (`companyDomain.ts`); "thank you for your interest" no longer marks a job applied; bounces, auto-replies and alias mail no longer count as Gmail replies and a network blip no longer forces a reconnect; malformed AI JSON is never cached; Write/Resume/Answers reset per job; one logged send per draft; Greenhouse pages without JSON-LD read correctly; autofill on EU Greenhouse and Lever boards. Checked by loading `dist/` in real Chrome (CDP `Extensions.loadUnpacked`) and filling a live Greenhouse form | Done | `tests/unit/hardening.test.ts` |
| End-to-end run (v2.9.2): the built extension in real Chrome with real Groq/Gemini keys and a fictional resume, on live Greenhouse and Ashby jobs: keys, resume PDF import, Analyze, checks, evidence table, Write, Open in Gmail, tailoring, answers, Interview Pack, Discover, Daily 5. Fixed what it found: the AI keys card closed after the first key (Gemini field hidden), generic role keywords ("engineer", "site") filled Discover and the Daily 5 with unrelated jobs, drafts and the recipient were lost on any tab switch (including the Gmail tab), a resend was possible after coming back, and filler like "my work aligns with" got through | Done | `src/services/targets.ts`, `views/WritePanel.tsx` |
| Full application fill (v2.10): a content-only form engine reads every question (text, textarea, select, React dropdown, typeahead, radio, checkbox list, Yes/No buttons), answers from the profile and saved Application answers, sends open questions to the user's AI key (answers grounded in resume facts, unsupported sentences cut, company-name typos fixed), and shows a card of filled / written / left-for-you with reasons. Never ticks consent, never answers diversity questions unless the user opted to decline, never picks a "Yes, <specific visa>" variant, never submits. Tested on saved real forms (GitLab/Greenhouse, Palantir/Lever, Notion/Ashby) and live in Chrome | Done | `src/content/formEngine.ts`, `src/content/index.ts`, `src/services/formAnswers.ts`, `views/YouView.tsx` |
| Write to up to 5 people: ladder contacts or typed work addresses, one role-aware email each (founder, hiring manager, recruiter, inbox, connection), unsupported sentences cut, Gmail drafts with the resume attached (multipart MIME) or one compose window at a time | Done | `src/services/multiOutreach.ts`, `views/ReachOutCard.tsx`, `src/services/gmail.ts` |
| Autopilot (v2.11, opt-in): hand it any jobs (Now, Radar, all saved). For each: posting from the ATS API (or the page in a background tab), company website found and verified by its homepage, Real/Safety/Fit checks (shared `jobChecks.ts`), team page + GitHub + news research, one grounded email per verified address sent through the user's Gmail (resume attached, spaced out, daily cap), follow-ups sent in-thread, then the form filled in a background tab and submitted when nothing required is left. Pauses with a notification for consent ticks, CAPTCHAs and required questions it can't answer. Research runs in an offscreen document (DOMParser) | Done | `src/services/autopilot/*`, `src/offscreen/index.ts`, `views/AutopilotViews.tsx` |
| Tests: 289 unit tests incl. a real Greenhouse form fixture; live checks incl. 126 real postings that must pass Scam Shield; GitHub Actions CI | Done | `tests/`, `.github/workflows/ci.yml` |

**Commands**

```
npm run build           # tsc + vite → dist/ (load unpacked in chrome://extensions)
npm run generate-icons  # brand SVG → PNG icons + store tile
npm run store:screenshots  # four 1280×800 store screenshots from the demo panel (needs Chrome)
npm run verify-seeds    # re-check the Radar suggestion list against live boards
npm run preview:panel   # dev server; open /sidepanel.html?demo for sample data
npm test                # unit tests (runs in CI on every push)
npm run test:live       # checks every live job source still answers in the expected shape
```

---

## 4. Roadmap: one Antigravity prompt per phase

Paste each prompt as is. Each one assumes the rules in section 1 and ends with acceptance criteria. Run `npm run build` after each phase and load `dist/` in Chrome to check.

### Phase A: Scam Shield and repost fingerprint (India-first) — ✅ done in v2.2

> In the Hirivo Chrome extension (read HIRIVO_MASTER_PLAN.md section 1 first), add `src/services/scamShield.ts`.
>
> It runs deterministic checks on the extracted job description and contact details, and returns `{ level: 'clear' | 'caution' | 'risk', reasons: string[] }`. The checks:
> - Asks for any fee or deposit (registration, training, security, kit, refundable).
> - Says to contact only via WhatsApp or Telegram, or gives a personal phone number as the only contact.
> - Recruiter or contact email on a free domain (gmail, yahoo, outlook, rediffmail…) for a company that has its own domain.
> - Salary that is extreme for the title, e.g. above ₹1L/day or "earn ₹50,000 weekly from home".
> - Urgency phrases ("limited seats", "joining today").
> - Domain younger than 90 days, or no MX record (reuse `legitimacyScorer.ts`).
>
> Then add a repost fingerprint:
> - Normalise the description (lowercase, strip numbers and dates and whitespace), SHA-256 it, and store `{hash, jobId, firstSeen, lastSeen, seenCount}` in a new Dexie table `fingerprints` (schema version 4).
> - If the same hash appears with a different job id or a newer posted date, add a reason "Same description seen N times since <date>".
>
> Feed both into the Safety pill and the "Is the company real?" card in `EvidencePanel.tsx`.
>
> Acceptance:
> - A pasted fake listing ("pay ₹1,999 registration, WhatsApp only") shows Safety: Risky with the exact reasons.
> - A real Razorpay posting shows Clear.
> - No network calls beyond RDAP and DoH.

### Phase B: Evidence-table fit and Proof Sprint — ✅ done in v2.3

> Replace the single-prompt fit check in `src/services/fitAdvisor.ts` with a two-step check that uses `routeLLMRequest`.
>
> 1. Extract a requirements list from the job description: `[{id, text, kind: 'must'|'nice', years?}]`, using taskType 'general' so it runs on the fast model.
> 2. For each requirement, return the best matching resume fact id or null, plus a one-line reason. Use taskType 'fit_analysis'.
>
> Compute the score in code: musts count 2× and nice-to-haves 1×. Never let the model invent the number.
>
> Show an evidence table in `EvidencePanel.tsx`: each requirement with a green fact tag or a red "gap".
>
> Then add `src/services/proofSprint.ts`. When the score is between 40 and 70, generate a 3–7 day mini-project that closes the biggest must-have gap: title, scope, stack, daily steps, and what to show at the end. Show it under "Close the gap" with a button "I finished this", which adds a new resume fact ("Built X to learn Y").
>
> Acceptance:
> - The score equals the formula applied to the table.
> - A frontend resume against a senior Go job scores under 40 with gaps listed.
> - Finishing a sprint adds a FACT that the writer can cite.

### Phase C: Contact ladder and Hook Finder — ✅ done in v2.4 (alumni: LinkedIn's export has no school column, so alumni are a search the user runs, plus a shared-college tag when an export includes schools)

> Add `src/services/contactLadder.ts` returning ranked candidates with a `why` field, in this order:
> 1. 1st-degree connections (existing CSV)
> 2. Alumni: connections whose Position/Company history matches the user's college. Also add a `school` column parse if the CSV has one.
> 3. People named on the company's own `/team`, `/about`, `/people` and `/leadership` pages, fetched only after the user approves that origin via `chrome.permissions.request`.
> 4. Public GitHub org members (`api.github.com/orgs/{org}/members`, unauthenticated, 60 requests/h, cached).
> 5. The careers@ inbox.
>
> Add `src/services/hookFinder.ts` for recent, linkable signals. It uses only these free sources:
> - The company blog RSS/Atom (discover `<link rel="alternate" type="application/rss+xml">` on the homepage).
> - GitHub releases for their top repos.
> - Hacker News via `hn.algolia.com/api/v1/search?query=<company>&tags=story`.
> - Google News RSS `news.google.com/rss/search?q=<company>`.
>
> Show the 3 freshest items with dates and links in the Write panel, so a click fills the hook field. Never generate a hook without a source link.
>
> Acceptance:
> - Each hook has a URL and a date under 90 days old, or none is shown.
> - Every contact shows why it is ranked where it is.

### Phase D: Reply-Likelihood meter, A/B subjects, learning loop

> Add `src/services/replyMeter.ts`, a deterministic score from 0 to 100 with a named reason for each failed check:
> - 50–125 words
> - Exactly one question or ask
> - A sourced hook in the first two sentences
> - Subject of 6 words or fewer, with no "Application for"
> - No attachment mention
> - Flesch reading ease of 60 or more
> - Linter clean
> - At least one fact cited
>
> Show it as a `Meter` in `WritePanel.tsx`, with the failing checks listed.
>
> Generate 2 subject options and record which one was sent.
>
> In `PipelineView.tsx`, show reply rate by subject style, hook type and contact type (stored on `OutreachRecord`). After 10 or more sends, pass the best-performing pattern to the writer prompt as a hint.
>
> Acceptance:
> - The meter changes live as you edit.
> - Pipeline shows reply rate per contact type.

### Phase E: Daily 5 and Interview Pack — ✅ done in v2.7

> Add a "Daily 5" card at the top of Radar. Once a day (alarm at 8:00 local time), pick the 5 best roles from the watchlist plus recently analyzed jobs.
> - Rank by fit (if scored), freshness (days on board) and a warm path existing.
> - Exclude roles marked doubtful or risky.
>
> Send one notification: "Your 5 for today".
>
> When an outreach is marked "Got a reply", generate an Interview Pack: what the company does (from their homepage meta and the hooks), 8 likely questions for the role, the user's 3 strongest facts for it, and 3 smart questions to ask. Store it on the outreach record and show it in Pipeline.
>
> Acceptance:
> - Daily 5 never includes a role whose Real pill is Doubtful.
> - The Interview Pack only cites facts from the resume.

### Phase F: Gmail power mode (bring your own OAuth client) — ✅ done in v2.8 (uses a Web application client with the chromiumapp.org redirect and the authorization-code + PKCE flow; Google marks the implicit flow legacy)

> Add an optional "Connect Gmail" flow in You.
> - Explain step by step how the user creates their own Google Cloud project, enables the Gmail API, creates a Chrome-extension OAuth client with this extension's ID, sets the consent screen to Testing, and adds themselves as a test user.
> - Store the client ID locally and use `chrome.identity.launchWebAuthFlow`, so no `oauth2` key is needed in the manifest. Request `gmail.compose` and `gmail.readonly`.
> - When connected: create real drafts in-thread for follow-ups, and poll threads every 3 hours to auto-mark replies (stop follow-ups).
> - When not connected: keep the current compose-URL flow.
>
> Note: these are restricted scopes. A public OAuth client would need Google verification, which is why each user brings their own.
>
> Acceptance:
> - Without setup, nothing changes.
> - With setup, a reply in Gmail flips the record to Replied within one poll.

### Phase G: Store launch — ✅ done in v2.9 (`tests/unit/manifest.test.ts` enforces the acceptance rule on every push; screenshots come from `npm run store:screenshots`)

> Update `CHROMEWEBSTORE.md`: rewrite the listing from section 2 and 3 of this file, justify every permission in `public/manifest.json`, and make no unverifiable numbers ("10x", "23% ban rate").
>
> Create 1280×800 screenshots of Now, Radar, Pipeline and You, from `npm run preview:panel` with `?demo` at 400 px wide, centred on a paper background with a one-line caption each.
>
> Write a privacy policy page (`docs/privacy.md`) that matches section 1 rules 5 and 6.
>
> Acceptance: every permission in the manifest is used in code and justified in the doc.

---

### Phase H: More discovery sources (after A–G)

> Add sources to `src/services/discover/` following `boards.ts`: return `RawJob[]`, credit the source, respect its limits, and add a live test in `tests/live/`.
>
> Candidates:
> - Wellfound and Instahyre via JSON-LD on pages the user opens (already supported by save-from-page).
> - Public Workable (`apply.workable.com/api/v1/widget/accounts/{slug}`) and SmartRecruiters (`api.smartrecruiters.com/v1/companies/{id}/postings`) boards in the YC board finder.
> - Indian startup lists with open data licences.
>
> Never add a source that requires login or forbids automated access.
>
> Acceptance: `npm run test:live` passes for the new source, and Discover credits it.

## 4b. Competitive audit (October 2026)

What competitors had that Hirivo lacked, and what was done. Sources: Jobright's own 2026 comparison, Stork's Simplify vs Teal, Scoutify's 2026 roundup, Unstar's 2026 review analysis.

| Gap | Who had it | Status |
|---|---|---|
| Resume ↔ job keyword check | Teal (Keyword Scanner), Jobright | Done: deterministic, works without a key, "add only if true" |
| Answers to application questions, cover letters | Simplify, Jobright | Done: fact-backed, same company-claim guard as emails |
| Autofill beyond 4 ATS | Simplify (100+) | Partly: 13 ATS incl. Workday, iCIMS, SmartRecruiters, Keka, Darwinbox, Zoho Recruit, Freshteam. Next: multi-step Workday pages, dropdowns |
| Resume tailoring per job (rewrite) | Teal, Jobright | Done, honestly: reorder and reword only; every rewrite is checked against its source line in code |
| Auto-submit | Simplify Autopilot, Jobright agent | Deliberately not built: spam, bans and bad applications. Hirivo fills; the user submits |
| Silent applications (18% of 1–3★ app reviews) | — | Done: one-week nudge to message the team, contact ladder |
| Ghost jobs (24% of 1–3★ reviews) | GhostJob-style detectors stop at a warning | Done: company-board check, repost fingerprint, placeholder detection, Scam Shield |
| Works with no setup | Competitors host AI | Open: free BYOK keys plus no-AI features; Pro hosted AI later |

Found in live testing of the Interview Pack: Google News and HN return namesakes ("Ross Atlan releases debut single", a different Malaysian Atlan, someone's "Show HN: Atlan" side project). Third-party headlines now need a word of the company's own context (homepage + job description), and Show/Launch HN posts count only when they link to the company's domain.

Found in real-key testing of emails: the model invented a figure ("handles 1.5 M monthly transactions") with a verb the claim check didn't know. Now any figure must come from a resume fact or the linked hook, the model gets one repair round, and "Remove them" deletes flagged sentences.

Found in real-key testing: Groq retired Llama 3.x (registry handles it); the writer invented company news ("recently launched a new checkout UI"), now blocked by the company-claim check; some postings are placeholders ("Job Description Needs to be Added"), now flagged.

## 5. Growth and money (after 100 real users, not before)

- **Free forever:** everything above with your own free keys.
- **Pro (~₹149/month or ₹999/year):** hosted AI so there's no key setup, sync across devices, unlimited watchlist and alerts. This is the only reason to ever run a server. Build it on Cloudflare Workers' free tier first.
- **Campus:** placement cells and bootcamps, priced per batch, with a cohort dashboard of anonymised reply rates.
- **Where users come from:** r/developersIndia and r/cscareerquestionsIndia, college WhatsApp and Telegram groups, LinkedIn build-in-public posts (show real screenshots of the Scam Shield catching fake jobs), and Product Hunt after the store listing is live.

## 6. Honest limits to keep in mind

- LinkedIn changes its page structure often. When Analyze fails there, update the selectors in `extractJob.ts`. JSON-LD covers most other sites.
- Free AI limits change. Groq and Gemini publish current limits in their consoles. Settings → AI keys shows today's usage.
- Gemini Nano needs a capable desktop GPU, so treat it as a bonus, never a requirement.
- Company boards not on Greenhouse, Lever or Ashby show "Unconfirmed" on the Real pill rather than a fake verdict.
