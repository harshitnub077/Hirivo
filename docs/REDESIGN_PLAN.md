# Hirivo 4.0: one flow instead of four tabs

Written 26 December 2026. What students struggle with, what was wrong with v3.1, and what 4.0 changes.

## 1. What students are up against

| Problem | What was found | How sure |
|---|---|---|
| **Fake and pay-to-work internships** | A blog citing a January 2026 VTU (Karnataka) snapshot says 30,345 of 65,710 students who secured an internship were paying the host and 11% got a stipend. IIT Roorkee and PIB Fact Check have issued warnings; AICTE's portal is free to register on. | Warnings: solid. The VTU figures come second-hand from a vendor blog. |
| **Applying into silence** | Students describe 100-200+ applications on LinkedIn, Internshala and Naukri with few or no replies. | Anecdotal, and people with no replies post more. |
| **Volume alone doesn't fix it** | One person reports 300-400 applications and 150+ cold emails in a month with no calls. | One account, but it matches the pattern above. |
| **Long, generic emails** | Whali, a student cold-email tool, reports 11.9% replies under 100 words against 1.9% at 100-200, and about 14% from founders against 2% from HR or generic inboxes. | One vendor's data, method not published. Gong's sales research also says 100 words or fewer. |
| **Extensions that get in the way** | Reviews of Simplify's Firefox add-on complain of repeated logins, slow pages, a tutorial that can't be skipped, and brittle Workday fills. | Small, self-reported sample. |
| **Risk to the LinkedIn account** | LinkedIn's help pages prohibit extensions that scrape or automate activity and say accounts can be restricted or shut down. | Official. |

What follows from this: fewer steps before the first real match; fakes removed before the student sees them;
founders and hiring people first; short emails about the actual job; one place that says what needs doing.

## 2. What was wrong with v3.1

1. **Setup was scattered.** Resume on Now, roles on Radar, AI key, Gmail and Autopilot under You. The resume was read before the AI key existed, then the app asked for it again.
2. **Three levels of navigation** to reach a job: Radar → Discover / Watchlist → For you / Saved / Applied / Startups, with "5 for today" as a fourth list of the same jobs.
3. **Several ways to do one thing.** Write was a button, a tab and a card inside People. Applications were listed in both Radar and Pipeline.
4. **Names that need explaining.** Now, Radar, Pipeline, Evidence.
5. **No sense of progress.** Nothing answered "is it working, how many today, what needs me?"
6. **Settings were a wall:** ten sections and about 75 controls on one screen.

## 3. The flow

```
Set up (once, 4 steps)  →  Home: Start  →  Matches: review  →  Tracker: replies
```

| Place | The one question it answers | Replaces |
|---|---|---|
| **Set up** | What do you want, and may Hirivo act for you? AI key → resume → search → sending. Every step can be skipped. | Get set up, and five scattered forms |
| **Home** | Is it working, and what needs me? Today's companies against the limit, Start / Pause, everything waiting on the user, the page that's open. | Now (empty state), Your 5, the Autopilot switch |
| **Matches** | Which jobs are worth it? One list, best first, fakes hidden. | Discover, Watchlist, four filters |
| **Tracker** | Where does each company stand? One row per job: people written to, notes, application, replies. | Pipeline's five lists, Radar → Applied |
| **Job** | Should I, and who do I write to? Verdict, then people, then the rest folded away. | Five tabs |
| **Settings** | Eight short pages behind the gear, named exactly as messages refer to them. | Ten accordions |

## 4. Rules that don't change

- Automation is off until the user presses Start and has read what it will do.
- LinkedIn is never clicked, messaged or browsed for the user. Hirivo writes the note; the user sends it.
- Only verified work addresses are emailed; never guesses, never a personal Gmail.
- Every claim traces to the resume.

## 5. Build order

1. Outreach: founders and hiring people only, written from the job description and the role wanted. **Done**
2. Search: remote jobs LinkedIn labels only with a city, fake screening, hiring posts, 100 a day. **Done**
3. `services/tracker.ts`: one row per job from the four tables, with its stage and next step. Pure, unit-tested. **Done**
4. Shell, Home, Set up, Matches, Tracker, Job, Settings. **Done**
5. Checks: unit tests, build, every screen, both themes, real Chrome. **Done**, except real AI emails, real sending and a real LinkedIn post search.

## 6. Sources

- [Pay-to-Intern in India](https://www.fueler.io/blog/pay-to-intern-in-india-how-mandatory-internships-created-a-market-for-paid-certificates-2027-report) · [IIT Roorkee warning](https://news.careers360.com/iit-roorkee-fake-internship-scam-warning-third-party-training-fraud-students-launched-global-spark-ihub/amp) · [AICTE rules](https://www.careerindia.com/features/aicte-internship-scams-new-2026-rules-to-identify-fake-offers-and-protect-your-career-011-65999.html)
- [r/developersIndia on intern offers](https://redlib.ssps.io/r/developersIndia/comments/1l7cup4/why_am_i_not_getting_intern_offers_feeling_stuck) · [300-400 applications, no calls](https://leetcode.com/discuss/post/8558709/2-yoe-300-400-job-applications-150-cold-jcrbu/)
- [Whali student cold-email data](https://whali.co.uk/blog/cold-email-data-study-students-2026) · [Whali, 100 emails](https://whali.co.uk/blog/sent-100-cold-emails-internship-results) · [Gong on cold email](https://www.gong.io/resources/labs/does-cold-email-even-work-any-more-heres-what-the-data-says/)
- [Simplify reviews](https://addons.mozilla.org/en-US/firefox/addon/simplify-jobs/reviews) · [LinkedIn: prohibited software](https://www.linkedin.com/help/linkedin/answer/a1341387) · [Google: sender guidelines](https://support.google.com/mail/answer/14229414?hl=en)
