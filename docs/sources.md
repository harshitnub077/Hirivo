# Job sources

Every search runs in the user's own Chrome, on their own connection. Servers get turned away by
LinkedIn (HTTP 429), Naukri ("recaptcha required") and Indeed (a Cloudflare check); a normal
browser does not. Adapters live in `src/services/discover/sources/`, each with a saved real page
in `tests/fixtures/sources/` and a test in `tests/unit/sources.test.ts`.

| Site | How it is read | Filters sent | Posted time | Limits |
|---|---|---|---|---|
| LinkedIn | `fetch` of `jobs-guest/jobs/api/seeMoreJobPostings/search`, `credentials: 'omit'` (never the user's session) | `keywords`, `location` (city + country, `India` or `Worldwide`), `distance` (miles = km × 0.621), `f_TPR=r<seconds>`, `f_JT` (`I` internship, `F` full-time), `f_WT` (1 on-site, 2 remote, 3 hybrid), `f_E` | `<time datetime>` on each card | 3 queries × 2 pages, 2.5 s apart; 429/999 → "Blocked" |
| Naukri | results page opened in an inactive background tab, read by `extractJobListFromPage`, tab closed | path `/<query>-jobs-in-<city>`, `jobAge`, `experience` | `.job-post-day` ("2 days ago"); "Starts in…" is ignored | at most 2 background tabs at a time; a check page → "Blocked" |
| Indeed India | same as Naukri, `in.indeed.com/jobs` | `q`, `l`, `radius` (km), `fromage`, `sc=0kf:jt(internship);` | `pubDate` in the page's `mosaic-provider-jobcards` JSON | as Naukri; Cloudflare check → "Blocked" |
| Internshala | `fetch` of the listing HTML | path `/internships/<category>-internship-in-<city>/` (31 categories; nearby cities for the radius; `work-from-home`), `/jobs/…` for jobs | `.color-labels` ("1 day ago", "Just now") | one page per category and city |
| Unstop | `fetch` of the public search API | `opportunity=internships|jobs`, `searchTerm` | `approved_date` / `updated_at` | one call per query |
| Investors' startup boards (22) | `fetch` of each board's public `/jobs` page, `__NEXT_DATA__` JSON (their data API asks robots to stay out, so it isn't used) | `filter=` base64 JSON: `seniority`, `work_mode`, `searchable_locations` | `createdAt` | 4 at a time, every 6 hours at most |
| Workable, SmartRecruiters | public search JSON across every company on them | role, India / remote | `created`, `releasedDate` | one page at a time, every 3 hours at most |
| RemoteJobs.org | public API; states the countries each job takes | role | `posted_at` | every 3 hours at most |
| Student internship lists | three GitHub lists (speedyapply's two outside the US, vanshb03's data file); only roles open to India or anywhere are kept | none; filtered here | age in days | every 6 hours at most |
| Companies' own boards | public feeds of Greenhouse, Lever, Ashby, Recruitee, Workable, SmartRecruiters, Personio and Teamtailor (`companyBoards.ts`). Starts from `boardSeeds.json` (388 boards, checked 2026-12-27) and adds every board linked in any other source | none; keeps roles open to India or anywhere | from the board | each board about once a day, 6 at a time, 140 s a search; a board that is gone three times rests for a month |
| Small remote-job sites (7) | RSS or JSON feeds: We Work Remotely, Real Work From Anywhere, NoDesk, Remote First Jobs, Jobspresso, Crypto Jobs List, Working Nomads | none; filtered here | `pubDate` (Crypto Jobs List gives none) | every 3 hours at most |
| Posts | Bluesky search, three Mastodon tags, Hacker News job posts and comments | role words | when it was posted | every 2 hours at most. A post becomes a match only if it names a role, a company and a full link |
| Articles | feeds of FoundTheJob, FreshersHunt, OffCampusJobs4u, FresherOpenings; up to 5 articles opened per blog | none | `pubDate` | every 2 hours at most. Kept only with a link to the employer's own page |
| Web search | Groq's, with the user's key | first role, remote or India | none | once a day; used only to find company boards, which are then read directly |
| The Hub | public list page, remote internships at Nordic startups | `search`, `isRemote` | not given | every 6 hours at most |
| LinkedIn hiring posts | links from Groq's web search (the user's key, twice a day) or a Google results page the user has open; then each post's public page, `credentials: 'omit'` | role, India / worldwide | `datePublished` | up to 20 posts a search, stops at a block |
| YC, HN, remote boards, Watchlist | public JSON APIs (unchanged) | role keywords | from the API | as before |

**Radius.** LinkedIn and Indeed take a radius directly. Naukri and Internshala are searched for
each city within the radius (`nearbyCities` in `discover/geo.ts`), and every result whose location
names a known city is filtered by straight-line distance.

**Duplicates.** One job per company + title + city (`dedupeKey`). A copy with no city
("Worldwide", "Remote") counts as the same job as any city's copy. The company's own board wins,
then the copy with the clearest way to apply (`SOURCE_RANK`).

**India or abroad.** `discover/region.ts` reads the listing's own place. A remote job naming other
countries is "limited" and stays behind a link in Matches; one naming none is "unclear" and says so.
Automation never applies to limited ones.

**Internshala companies.** Each company's record on Internshala (since when, listings, hired) is read
once per company before its listings are shown (`discover/internshalaCheck.ts`). Thousands of hires from
a few hundred listings, or many listings and no hires, hides them.

**Tried on 2026-12-26 and left out.** Sites that refuse automated reading: The Muse, Dice, Seek, Prosple,
GradConnection, Climatebase, Hiring Cafe, Wellfound's lists, Consider boards (Peak XV, Lightspeed). Read
fine but list almost no internships: Landing.jobs, 4 Day Week. (We Work Remotely and Working Nomads were added on 2026-12-27 for their worldwide jobs.) On-site
only, needing a local work permit: MyCareersFuture (Singapore), JobTech (Sweden), NAV (Norway), Job Bank (Canada).

**When a site blocks.** The source shows "needs attention" in Matches, under the search with the
reason, and the other sites keep working. Opening the site once in Chrome and passing its check
usually clears it.

**Markup changes.** If a site's page changes and an adapter finds nothing, its fixture test still
passes but Sources shows 0 jobs. Save a fresh page into `tests/fixtures/sources/`, update the
selectors, and rerun `npm test`.

**Tried on 2026-12-27 and left out.** Reddit (its terms need a licence for automated reading), aijobs.net and Authentic Jobs (no job feed), Fosstodon and Hachyderm (need a sign-in), FreshersNow and SeekAJob (mostly not jobs), NoticeBard (stale), SimplifyJobs' lists (14 MB each, nearly all in the US; their company boards seeded the list instead).

## People

| Source | What it gives | How |
|---|---|---|
| Company website | Names, roles, listed addresses, hiring inboxes | Home, /about, /team and similar pages, with the user's OK for that site |
| YC company page | Founders, titles, the LinkedIn links they published | `ycombinator.com/companies/<slug>`, `data-page` JSON; matched by website |
| LinkedIn (user-opened) | Current staff on a people search or a company's People tab | The user opens the page (Find them on LinkedIn) and presses Read people on this page; Hirivo reads the visible cards once |
| LinkedIn export | People the user knows, sometimes with emails | `Connections.csv` the user imports |
| GitHub | Engineers in the org; commit addresses as email-format evidence only | Public API, 3 calls at most per company |

**Email format.** A format (first.last, flast, first…) is confirmed only when at least one real
address at the domain fits it, no other real address contradicts it, and the domain has MX
records. Shared inboxes and nicknames are ignored. Confirmed addresses are labelled with the
proof ("seen in priya.sharma@acme.in"); everything else stays a labelled guess and is never
emailed automatically.

**Not used.** Search-engine discovery of LinkedIn *people* (`site:linkedin.com/in`; posts do work on Google): checked live in October
2026, Google ignores the operator and wraps result links, and Bing and DuckDuckGo answer with a
check. Wellfound's people pages sit behind a Cloudflare check. LinkedIn company pages need a
sign-in.
