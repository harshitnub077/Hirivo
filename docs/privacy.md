# Hirivo privacy policy

**Effective:** 27 December 2026
**Applies to:** the Hirivo Chrome extension, version 4.0.0 and later

Hirivo is built so that your job search stays yours. There is no Hirivo server, no Hirivo account and no analytics. The people who make Hirivo cannot see your resume, your contacts, your messages or which jobs you look at.

## The short version

- Everything Hirivo knows about you is stored in your own browser.
- Hirivo sends data only where you point it: your chosen AI provider, the public sources that check a job, and Gmail when you choose to send.
- Hirivo finds business contact details only, never personal emails or phone numbers, and labels guessed addresses as guesses.
- You can export or delete everything at any time from **Settings → App and privacy**.

## What Hirivo stores, and where

All of this lives on your computer, in the browser's IndexedDB database for Hirivo (`HirivoDB`) and in the extension's local storage. None of it is synced to your Google account or sent to Hirivo.

| What | Where it comes from |
|---|---|
| Your profile: name, email, phone, college, links | You type it in, or Hirivo reads it from the resume you upload |
| Application answers: current company and title, degree, notice period, current and expected salary, countries you can work in, languages | You type them in (some come from your resume); Fill uses them on application forms |
| Answers you typed or changed on application forms | Kept on your computer so the next form that asks the same is filled in. A detail your profile was missing, such as your city, is added there. Your last 12 longer answers to single companies are kept as examples of how you write; when the AI writes for you, up to three are sent to your AI provider with the questions. Personal questions (gender, health, religion and similar), ID and bank numbers and agreements are never kept. See, change or delete them in **Settings → Answers** |
| Resume facts and your original resume file | The resume you upload |
| Jobs you analyse or save, with their verdicts | Pages you open and ask Hirivo to check or save, and the job sites your search reads |
| Connections | The connections file you download from LinkedIn yourself and upload. Names, jobs, any email a person shares, and when you connected; with your messages in the zip, only the date each person last wrote. Also what a LinkedIn connections page or profile you open says when you press **Read this page**. It is matched to your jobs on your computer. The list is never uploaded. If you press **Rewrite with AI** for one person, their name, job and headline go to your AI provider with that request |
| Contacts at a company | The job posting, the company's own public team page, its public YC page and GitHub organisation, LinkedIn pages or hiring posts you ask Hirivo to read, and its published hiring inbox |
| Drafts and outreach history | What you write and send with Hirivo |
| Your writing style | Sample emails you paste in, reduced to style notes |
| AI keys | You paste them in; they stay in this browser |
| Gmail connection (optional) | Your own Google OAuth client ID and secret, and the tokens Google returns |
| Caches | Recent AI answers, job-board results, company site lookups and daily AI usage counts, to save your free quota |

## Where your data goes

Hirivo sends data off your computer only in these cases, and only directly from your browser to the service named.

**Your AI provider.** When you use an AI feature (writing an email, checking fit, tailoring your resume), Hirivo sends the job description, the relevant resume facts and, for outreach, the recipient's name and role and the parts of your search that match the job, to the provider you set up: Groq, Google Gemini or OpenRouter, using your own key. Their privacy policies apply to that request. If your computer supports Chrome's built-in AI, some checks run on your device and nothing is sent. Many features, including Scam Shield's rules, the keyword check and autofill, use no AI at all.

**Public sources that check a job.** To tell you whether a job is real and safe, Hirivo looks up the company's name or domain on public services: Greenhouse, Lever and Ashby job boards, RDAP (domain age), Google's public DNS (mail records), GitHub, Google News and Hacker News search. These requests contain the company name or domain, not your personal details.

**Job sites for your search.** Hirivo asks LinkedIn (its public job listings, without your LinkedIn sign-in), Naukri, Indeed, Internshala, Unstop, 22 investors' startup job boards, Workable, SmartRecruiters, RemoteJobs.org, The Hub, internship lists on GitHub, seven small remote-job sites (We Work Remotely, Real Work From Anywhere, NoDesk, Remote First Jobs, Jobspresso, Crypto Jobs List, Working Nomads), public posts on Bluesky and Mastodon, four Indian fresher-job blogs, the public job boards of companies it has come across, Remotive, Remote OK, Himalayas, Jobicy, Arbeitnow, Hacker News search and the open YC company list for open roles. Naukri and Indeed are read by opening their results page in a background tab, which closes after reading. A request contains your search: role words such as "frontend intern", the city and radius, and how recent. It never includes your name, email or resume. After a search, Hirivo also opens up to 60 of the new LinkedIn postings without your LinkedIn sign-in, to check their full text for signs of a fake job and to see who posted them, and up to 15 of those companies' public LinkedIn pages, for their website, size and hiring posts.

**Pages you open.** When you ask Hirivo to check a job, save jobs, save hiring posts or read people, it reads the page in that tab, on your computer. If you turn on autofill, Hirivo fills your saved details into application forms on Greenhouse, Lever, Ashby, Workable, Workday and similar sites, and attaches your resume. When you press Fill with Hirivo, the open questions on that form (for example "Why do you want to work here?") are sent with your resume facts, the text of your resume without your email and phone number, and the job description to your AI provider to write answers. If the form takes a cover letter as a file, one is written the same way. Hirivo accepts an agreement only if you gave it standing permission in Settings, and then only a privacy notice or a "my answers are true" box. It never types ID, bank or passport numbers, never answers diversity questions unless you chose "decline to self-identify" in Hirivo, and nothing is submitted until you press Submit, on the form or on Hirivo's card, unless you chose "Submit it without asking" in Settings.

**Gmail.** By default, Hirivo opens a Gmail compose window with your draft filled in, and you press Send. If you choose to connect Gmail power mode with your own Google OAuth client, Hirivo talks to the Gmail API directly from your browser to save drafts in your account (with your resume attached, if you choose) and to read the threads it started, so it can tell when someone has replied. It does not read other email. You can disconnect at any time from **Settings → Gmail**, and you can revoke access from your Google account's security settings.

**Automation (only if you turn it on).** For each job you hand it, Hirivo reads the posting and the company's public website, writes to founders and hiring people at the company whose work address is given in the posting, listed publicly, in your own LinkedIn export, in the company's email format proven by real addresses there, or the company's hiring inbox, and sends those emails from your Gmail with your resume attached. It fills in the application on the job's own application form and asks you before it is submitted, unless you chose "Submit it without asking". It also writes LinkedIn notes for you to send yourself. If you leave "Take new matches by itself" on, it does the same for the best new jobs from each search, within the daily limits you set. For jobs found on LinkedIn it reads LinkedIn's public job page without your LinkedIn sign-in, and looks for the same job on the company's own job board, by asking the public lists of eight hiring systems for the company's open roles, and on the company's careers page if you allowed websites. If it isn't found, Hirivo opens the job's page for you, and fills in the company's form in the tab your click on Apply opens. It does nothing on the LinkedIn page itself. It never emails a guessed address, never ticks consent boxes, never solves CAPTCHAs, and never acts on LinkedIn. Everything it does is logged in the Tracker.

Hirivo does not sell, rent or share your data with anyone, does not use it for advertising, and does not use it for any purpose other than helping you find and apply for jobs.

## Contact details of other people

Hirivo helps you find the right person to contact at a company. It follows strict limits:

- **Business details only.** Hirivo looks for work email addresses at the company's own domain and the company's published hiring inboxes. It never looks up personal email addresses or phone numbers.
- **Guesses are labelled.** When Hirivo suggests an address from a common pattern (like `first.last@company.com`), it marks it as a guess, and only suggests it if the company's domain receives mail.
- **Public, work-related sources only.** Names and roles come from the company's own team page, its public GitHub organisation, its public YC company page (founders), your own LinkedIn connections export, the public LinkedIn page of a job or company in your matches (read without your sign-in), or a LinkedIn page you open and ask Hirivo to read, and the job posting itself. A work email that someone wrote in their own hiring post or job posting is used to answer that posting; a personal address there is never emailed automatically. Hirivo learns a company's email format (for example first.last@) only from real addresses at that company: ones listed on its site, in your export, or in its public GitHub commits. Those commit addresses are used only to learn the format; Hirivo doesn't store them or write to those people. Hirivo leaves out investors, customers quoted in testimonials and people who work elsewhere.
- **Company boards.** If you added a Groq key, Hirivo asks Groq's web search once a day which companies have openings for your first role. It sends only the role and "remote" or "India".
- **Hiring posts.** If you added a Groq key, Hirivo asks Groq's web search for LinkedIn posts hiring for your roles, twice a day. It sends only the role names. Hirivo then opens each public post without your sign-in and keeps the ones that are hiring.

**Only for jobs in your own matches.** Hirivo looks up the companies behind the jobs your search found, a few at a time, and keeps the result only on your computer. It does not build a directory of people, and **Delete everything** removes it all.

## Your keys and Gmail tokens

Your AI keys, your Google OAuth client secret and your Gmail tokens are stored only in this browser's local database. They are never synced, never sent anywhere except to the service they belong to, and never included in an export. When you import a backup, your current keys stay as they are.

## LinkedIn

Hirivo never uses your LinkedIn session to search. Your saved search reads LinkedIn's public job listings, the same ones anyone sees without signing in, and sends no LinkedIn cookies. On LinkedIn pages, Hirivo reads the job, search results or people you are looking at only when you press the button that asks it to. LinkedIn's rules restrict extensions that read or automate its site, so even that is your choice each time. It writes connection notes for you to paste, and it never clicks, connects, messages or applies on LinkedIn for you.

## Export and delete

- **Export:** Settings → App and privacy → Export downloads everything Hirivo stores as a JSON file, with your keys and Gmail tokens removed.
- **Delete everything:** Settings → App and privacy → Delete everything erases Hirivo's database and local storage on this computer. It cannot be undone.
- **Uninstall:** removing the extension from Chrome removes all its data.

## Children

Hirivo is meant for job seekers and is not directed at children under 16.

## Changes

If this policy changes, the new version will be published at this address with a new effective date, and the change will be listed in the release notes. Hirivo will never start sending your data somewhere new without asking you first.

## Contact

Questions or concerns: open an issue at [github.com/harshitnub077/Hirivo/issues](https://github.com/harshitnub077/Hirivo/issues).
