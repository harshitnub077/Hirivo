# Chrome Web Store listing

**Name:** Hirivo: Real Jobs, Right People
**Version:** 4.3.0
**Category:** Productivity
**Language:** English (India), English
**Privacy policy:** [docs/privacy.md](docs/privacy.md). Publish it at a public URL (GitHub Pages, or the file's GitHub link) and paste that link into the dashboard.

## Short description (≤132 chars)
Finds internships and jobs near you on LinkedIn, Naukri and more, emails the right people, and fills every application for you.

## Detailed description

Hirivo is a job and internship automator for students and job seekers. Say once what you want, and Hirivo finds the freshest matches across LinkedIn, Naukri, Indeed, Internshala, Unstop and startup boards, filters out listings that look fake, finds the founders and hiring people, writes to them from the job description and your resume, prepares LinkedIn notes for you to send, and fills the application. It never invents anything about you and never acts on LinkedIn for you. Nothing is submitted until you say yes.

**Start with your resume.** Upload a PDF, Word or text resume. Hirivo fills your profile, keeps only facts it can trace back to the file, and suggests the roles you fit.

**Find real jobs near you.** Set what you want once: internships or jobs, your city and a radius, how recent, work mode, experience and minimum stipend. Hirivo searches LinkedIn's public listings, Naukri, Indeed, Internshala and Unstop from your own browser, plus YC startups, Hacker News "Who is hiring" and remote boards (Remotive, Remote OK, Himalayas, Jobicy, Arbeitnow). Every job shows when it was posted and how far away it is, and the same job on several sites appears once. When a company has its own Greenhouse, Lever or Ashby board, Hirivo links there instead of a copy. Every listing names its source. Follow any company and get told when a matching role is posted.

**Know before you apply.** Open a posting on any job site or careers page, open Hirivo, and it answers:

- **Real:** is the role on the company's own hiring board, and how long has it been open? Reposted descriptions are recognised.
- **Fit:** each requirement in the job is matched to a line on your resume, or marked as a gap. The score comes from that table, so a long shot is shown as a long shot.
- **People:** people you already know there (from your own LinkedIn data export), people on the company's team page and GitHub, and the hiring inbox, ranked by who is most likely to help and why.
- **Safety:** Scam Shield quotes the exact lines that look like fake-job tricks: registration fees, deposits, paid certificates, OTP or bank requests, chat-app-only contact, a personal email for a company role, a very new domain or one with no mail server.

**Write like a person.** Hirivo drafts a short email, a LinkedIn note and a referral ask. Every claim must point to a line on your resume, and lines it can't back up are flagged before you send. The opening line uses something real and recent from the company, with a link. Robotic phrases ("kindly do the needful", "I hope this finds you well") are caught. A reply meter shows which simple checks the draft fails, such as too long or more than one ask.

**Fill the whole application.** On Greenhouse, Lever, Ashby, Workable, SmartRecruiters, Workday and other application forms, Fill with Hirivo goes through every step and answers every question it honestly can: contact details, current role, education, notice period, salary, languages, work authorization, dropdowns, radio buttons and Yes/No questions. Open questions like "Why do you want to work here?" get answers written from your resume, in your voice. It attaches your resume, leaves agreements and diversity questions to you (you can let it accept two routine boxes: a privacy notice, and "my answers are true"), remembers what you answer so each question is asked once, lists anything it couldn't answer, and submits only when you say so. Hirivo also tailors your resume to each job by reordering and rewording what is already there, never by adding claims.

**Reach the people who hire.** Hirivo writes to the person named in the posting, founders, the hiring manager, recruiters and people you already know there, up to five per company, each with their own short email. If none of them has an address, it uses the hiring inbox. Sentences your resume does not back are cut before you see them.

**Follow up on time.** The email opens in Gmail for you to send. Hirivo reminds you on day 4 and day 9 and stops when you get a reply. Optional Gmail power mode, with your own Google app, saves real drafts (with your resume attached if you like), keeps follow-ups in the same thread and spots replies by itself.

**Use the people you know.** Upload the connections file LinkedIn lets you download, and Hirivo shows which of them are founders, HR or managers, or work where there is an opening you want. For each person it says what the job needs, picks the parts of your resume that answer it, and writes the message. Send it yourself on LinkedIn or from your own Gmail.

**Automation, if you choose.** Press Start on Home and Hirivo works through your matches: it checks the job is real and safe, finds the hiring people, emails verified addresses from your own Gmail with your resume attached, prepares LinkedIn notes for you, and fills in the application on the company's own form, in a tab you can watch. Then it asks: submit, or not? You set the daily limits (up to 100 companies), the minimum score, and which of these steps it may do. It takes at most two roles per company a week, skips listings that look fake, never emails a guessed address, and stops to ask you when a form needs a consent tick, a CAPTCHA or an answer only you can give.

**Safe for your LinkedIn account.** Hirivo never uses your LinkedIn session for searching: it reads LinkedIn's public job listings, the ones anyone sees without signing in. On LinkedIn pages it reads only what you are viewing when you ask it to, and it never clicks, connects, messages or applies there.

**Private and free.** There is no Hirivo server and no account. Your resume, contacts and history stay in your browser, and you can export or delete all of it in one click. AI runs on your own free Groq, Gemini or OpenRouter key, or on Chrome's built-in AI where your computer supports it. Many checks work with no key at all.

## Screenshots (1280×800)

| File | Caption |
|---|---|
| `store/screenshot-1-home.png` | Press Start. See what it found, what it is doing and what needs you. |
| `store/screenshot-2-matches.png` | One search across LinkedIn, Naukri, Internshala and more, with fakes flagged. |
| `store/screenshot-3-job.png` | Is it safe, is it still open, do you fit, and who should you write to? |
| `store/screenshot-4-tracker.png` | One row per job: what was sent, what needs you, who replied. |

Small promo tile: `store/promo-small-440x280.png`. Regenerate screenshots with `npm run store:screenshots` (see `scripts/store-screenshots.js`).

## Single purpose

Help a job seeker decide which jobs are worth applying to and reach the right person at each one, with messages backed by their own resume.

## Permission justifications

| Permission | Why |
|---|---|
| `sidePanel` | Hirivo's interface lives in the side panel and opens from the toolbar icon or Alt+H. |
| `storage` | Keeps small local caches: daily AI usage counts, recent job-board results, company site lookups, which application tab is being worked on, and which sites the user has allowed. |
| `scripting` | Reads the job on the current tab when the user asks Hirivo to check it, save its jobs or hiring posts, or read its people, and, for jobs under Automation, reads the posting and loads the form filler in a background tab. Nothing is injected otherwise. |
| `activeTab` | Gives Hirivo the open tab's address and one-time read access when the user opens the panel, so Analyze works without broad site access. |
| `alarms` | Checks followed companies every 6 hours, follow-ups and Gmail replies every 3 hours, the saved search every 2 hours, and builds the morning shortlist at 8:00 local time. |
| `offscreen` | Research on companies and LinkedIn's logged-out postings runs in an offscreen document, because reading company websites needs an HTML parser that the background worker doesn't have. It only runs during a search or while there are jobs for Automation. |
| `notifications` | Tells the user about new matching roles, due follow-ups, replies, the morning shortlist, and a single check-in a week after applying. |
| Host: `api.groq.com`, `generativelanguage.googleapis.com`, `openrouter.ai` | Sends the user's AI requests straight to the provider they chose, with their own key. |
| Host: `rdap.org`, `dns.google` | Domain age and mail-server checks for company legitimacy and Scam Shield. |
| Host: `boards-api.greenhouse.io`, `api.lever.co`, `api.ashbyhq.com` | Reads public job-board feeds to confirm a role is live, read its posting date and follow companies. |
| Host: `*.linkedin.com`, `*.naukri.com`, `*.indeed.com`, `*.wellfound.com`, `*.instahyre.com`, `*.cutshort.io`, `*.foundit.in` | Reads the job or the visible search results when the user presses Analyze or Save jobs. The saved search also reads public job listings: LinkedIn's logged-out job search (never with the user's LinkedIn session), and Naukri and Indeed results pages opened in a background tab and closed after reading. Nothing is clicked or posted on these sites. |
| Host: `*.greenhouse.io`, `jobs.lever.co`, `jobs.ashbyhq.com`, `apply.workable.com` | Reads job pages on Analyze, and fills application forms with the user's details and resume. Submitted only when the user says yes, unless they chose otherwise in Settings. |
| Host: `www.ycombinator.com` | For YC companies, reads the company's public YC page for its founders' names, titles and the LinkedIn links they published, so the user can write to them. |
| Host: `internshala.com`, `unstop.com` | The saved search reads public internship and job listings on Internshala and Unstop, filtered to the user's roles, city and dates. Each listing links back to its source. |
| Host: `jobs.accel.com`, `careers.antler.co`, `jobs.generalcatalyst.com`, `jobs.techstars.com`, `jobs.omnivore.vc`, `jobs.8vc.com`, `jobs.menlovc.com`, `talent.seedcamp.com`, `careers.speedinvest.com`, `jobs.earlybird.com`, `jobs.pointnine.com`, `jobs.kindredcapital.vc`, `jobs.byfounders.vc`, `jobs.blackbird.vc`, `jobs.airtree.vc`, `jobs.hub71.com`, `jobs.primary.vc`, `jobs.alleycorp.com`, `jobs.eniac.vc`, `jobs.underscore.vc`, `jobs.madrona.com`, `jobs.ascend.vc` | The saved search reads the public job boards where investors list openings at the startups they backed, filtered to internships, at most every 6 hours. |
| Host: `jobs.workable.com`, `jobs.smartrecruiters.com`, `remotejobs.org`, `thehub.io`, `raw.githubusercontent.com` | The saved search reads public job search pages used by small companies, and public internship lists kept by students on GitHub. No account is used. |
| Host: `api.smartrecruiters.com`, `*.recruitee.com`, `*.teamtailor.com`, `*.jobs.personio.de` | Reads the public job board of companies the search has come across, about once a day each, and fills their application forms. |
| Host: `weworkremotely.com`, `www.realworkfromanywhere.com`, `nodesk.co`, `remotefirstjobs.com`, `jobspresso.co`, `api.cryptojobslist.com`, `www.workingnomads.com` | Public job feeds of small remote-job sites, for the saved search. Each listing links back to its source. |
| Host: `api.bsky.app`, `mastodon.social` | Public posts that name an open role, a company and a link. Read without an account; the request contains only the role words. |
| Host: `foundthejob.com`, `freshershunt.in`, `offcampusjobs4u.com`, `fresheropenings.com` | Public feeds of blogs that post openings for students in India. An opening counts only when the article links to the employer's own page. |
| Host: `remotive.com`, `remoteok.com`, `himalayas.app`, `jobicy.com`, `www.arbeitnow.com`, `hn.algolia.com`, `yc-oss.github.io` | Public job APIs and open datasets for the search. Each listing is credited and links to its source. Hacker News search also finds recent company news for opening lines. |
| Host: `api.github.com`, `news.google.com` | Public GitHub org members and releases, and Google News headlines, for the contact ladder and opening-line suggestions. |
| Optional `identity` | Asked only when the user connects Gmail with their own Google OAuth client, to run Google's sign-in window. |
| Optional host: `gmail.googleapis.com`, `oauth2.googleapis.com`, `accounts.google.com`, `*.chromiumapp.org` | Asked only on Connect Gmail: saving drafts in the user's Gmail and reading their own threads to spot replies; checking the user's Google sign-in setup before the sign-in opens; and catching the sign-in result when it runs in an ordinary tab (the extension's own chromiumapp.org redirect address). |
| Optional host: `https://*/*` | Requested one site at a time when the user presses Analyze, Look up or Read people on this page on a site not listed above. If the user turns on Automation, it asks once for all sites, so Hirivo can read company websites, careers pages and job postings for the jobs the user hands it. |
| Content scripts: `boards.greenhouse.io`, `job-boards.greenhouse.io`, `job-boards.eu.greenhouse.io`, `boards.eu.greenhouse.io`, `jobs.lever.co`, `jobs.eu.lever.co`, `jobs.ashbyhq.com`, `apply.workable.com`, `*.myworkdayjobs.com`, `*.smartrecruiters.com`, `*.icims.com`, `*.recruitee.com`, `*.bamboohr.com`, `*.keka.com`, `*.darwinbox.in`, `*.zohorecruit.com`, `*.zohorecruit.in`, `*.freshteam.com`, `*.teamtailor.com`, `*.jobs.personio.de`, `*.jobs.personio.com` | Application-form pages only. Fills empty fields with the user's saved answers, writes answers to open questions from their resume when they press Fill with Hirivo, and attaches their resume. It presses Submit only for jobs under Automation with submitting turned on, and ticks an agreement only when the user gave standing permission for a privacy notice or a "my answers are true" box. |

Hirivo uses no remote code. Everything it runs ships in the package. It has no `web_accessible_resources`.

## Data use disclosure (dashboard answers)

**Data collected:** Hirivo collects nothing. It has no server. The data below stays on the user's device, and leaves it only as described.

| Dashboard category | Handled? | How |
|---|---|---|
| Personally identifiable information | Yes, on device | Name, email and phone from the user's own resume and profile, used to fill application forms the user opens. |
| Authentication information | Yes, on device | The user's own AI keys and, if connected, Gmail tokens. Stored in the browser, never synced or exported. |
| Personal communications | Yes, on device | With Gmail power mode, Hirivo reads only the threads it started, to spot replies. With Automation on, it sends the emails and follow-ups the user asked it to send. |
| Website content | Yes, on device | Job pages the user analyses, kept in local history. |
| Health, financial, location, web history, user activity | No | |

**Certifications:**
- Hirivo does not sell or transfer user data to third parties, outside the approved use cases.
- Hirivo does not use or transfer user data for purposes unrelated to its single purpose.
- Hirivo does not use or transfer user data to determine creditworthiness or for lending.

**Where data goes when the user acts:**
- Resume text and job descriptions go only to the AI provider the user set up, only when they use an AI feature.
- Company names and domains go to the public sources above (job boards, RDAP, DNS, GitHub, Google News, Hacker News search) to check and research a job.
- Emails go to Gmail only when the user opens a compose window or, in power mode, saves a draft. The user presses Send, unless they turned on Automation.

See [docs/privacy.md](docs/privacy.md) for the full policy.
