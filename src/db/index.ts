import Dexie, { type EntityTable } from 'dexie';
import type { ProfileField } from '../content/profileTypes';

export interface ResumeRecord {
  id: string; // 'primary'
  fileName: string;
  rawText: string;
  uploadedAt: number;
  wordCount: number;
}

export interface ResumeFact {
  id: string; // e.g., "FACT-01"
  category: 'METRIC' | 'SKILL' | 'ROLE' | 'PROJECT' | 'EDUCATION';
  claim: string;
  sourceSnippet: string;
  verified: boolean;
}

export interface LinkedInConnection {
  id: string; // auto-generated or composite
  firstName: string;
  lastName: string;
  fullName: string;
  company: string;
  companyNormalized: string;
  position: string;
  email: string;
  connectedOn: string;
  url?: string; // profile link from the export
  school?: string; // only when the export includes an education column
  headline?: string; // their own words, from a LinkedIn page the user had open
  readAt?: number; // when that page was read; unset when the details are from the file
  lastTalked?: number; // last message either way, when the user's file includes their messages and this person has written
  emailFrom?: 'file' | 'profile' | 'site' | 'format' | 'typed'; // how the address is known; never a guess
}

export interface JobSnapshot {
  id: string; // URL or hash
  url: string;
  title: string;
  company: string;
  companyDomain?: string;
  location: string;
  description: string;
  postedDate?: string;
  isReposted?: boolean;
  atsUrl?: string; // apply link found on the page, when it points at a known ATS
  atsType?: 'greenhouse' | 'lever' | 'ashby' | 'workable' | 'unknown';
  atsSlug?: string;
  atsPublishedAt?: string; // ISO date read from the ATS feed, not from the job board
  scamLevel?: 'clear' | 'caution' | 'risk';
  scamFindings?: { tone: 'risk' | 'caution'; text: string }[];
  ghostScore?: number; // 0-100 (high = likely ghost)
  ghostReasons?: string[];
  legitScore?: number; // 0-100 (high = established)
  legitDetails?: {
    domainAgeDays?: number;
    hasMx: boolean;
    mailProvider?: string;
    isFreeEmail: boolean;
  };
  fitScore?: number; // 0-100
  fitVerdict?: 'STRONG_FIT' | 'MODERATE_FIT' | 'DO_NOT_APPLY';
  honestAdvice?: string;
  skillGaps?: { skill: string; studyRecommendation: string; timeToAcquire: string }[];
  fitEvidence?: FitRequirement[]; // one row per job requirement; the fit score is computed from these
  proofSprint?: ProofSprint;
  tailoredResume?: TailoredResume;
  dealbreakers?: string[];
  matchingStrengths?: string[];
  poster?: { name: string; role?: string; profileUrl?: string; email?: string }; // who wrote the hiring post
  analyzedAt: number;
}

export interface FitRequirement {
  id: string; // R1, R2…
  text: string;
  kind: 'must' | 'nice';
  years?: number;
  factId: string | null; // FACT-xx, 'SKILLS' (listed only), or null for a gap
  reason: string;
  met: boolean;
}

export interface ProofSprint {
  gapId: string; // the requirement it closes
  gap: string;
  title: string;
  scope: string;
  stack: string[];
  days: { day: number; task: string }[];
  deliverable: string;
  factClaim: string; // the resume fact added when the user finishes
  createdAt: number;
  completedAt?: number;
  factId?: string;
  link?: string;
}

export interface TailoredBullet {
  factId: string;
  original: string;
  text: string; // what the tailored resume says
  changed: boolean;
  keptOriginalBecause?: string; // set when a suggested rewrite failed the honesty check
  why: string; // why it sits where it does
}

export interface TailoredResume {
  jobId: string;
  summary?: string;
  summaryDroppedBecause?: string;
  bullets: TailoredBullet[];
  skills: string[];
  covered: string[]; // job keywords the resume already shows
  missing: string[]; // job keywords it doesn't; add only if true
  usedAI: boolean;
  createdAt: number;
}

export interface DailyPick {
  id: string; // the job id (analyzed) or discovered id
  source: 'analyzed' | 'discovered';
  title: string;
  company: string;
  location?: string;
  url: string;
  score: number;
  reasons: string[];
  warm: boolean;
}

export interface DailyPicks {
  date: string; // local YYYY-MM-DD
  createdAt: number;
  picks: DailyPick[];
}

export interface InterviewPack {
  createdAt: number;
  companyBrief: string;
  sources: { title: string; url: string }[];
  questions: string[];
  strongestFacts: string[]; // fact ids, always from the user's resume facts
  askThem: string[];
  usedAI: boolean;
}

export interface ResumeFile {
  id: string; // 'primary'
  name: string;
  type: string;
  data: Blob;
  savedAt: number;
}

export type JobSource =
  | 'linkedin'
  | 'naukri'
  | 'indeed'
  | 'internshala'
  | 'unstop'
  | 'remotive'
  | 'remoteok'
  | 'himalayas'
  | 'jobicy'
  | 'arbeitnow'
  | 'hn'
  | 'yc'
  | 'watchlist'
  | 'startups' // investors' startup boards
  | 'workable'
  | 'smartrecruiters'
  | 'remotejobs'
  | 'github' // internship lists kept by students
  | 'thehub'
  | 'boards' // companies' own boards, learned from links everywhere
  | 'feeds' // smaller remote-job sites with a feed
  | 'web' // posts and articles
  | 'posts' // LinkedIn hiring posts found on the web, each opened and checked
  | 'page';

/** What the user is looking for. Set once in Setup or Matches; every search and alert uses it. */
export interface SearchProfile {
  jobType: 'internship' | 'fulltime' | 'both';
  workModes: ('onsite' | 'hybrid' | 'remote')[];
  experience: 'fresher' | '0-2' | '2-5' | '5+';
  city: string; // e.g. "Bengaluru"; empty with scope 'india' or 'remote'
  scope: 'radius' | 'india' | 'remote'; // around the city, anywhere in India, or remote anywhere
  radiusKm: 10 | 25 | 50 | 100;
  postedWithinDays: 1 | 3 | 7 | 30;
  minMonthlyPay?: number; // rupees; stipend or salary per month
  noAbroad?: boolean; // leave out remote jobs at companies outside India
  linkedinOnly?: boolean; // leave out every other job site
}

/** What a job's own page says beyond the list: who posted it, the company page, how to apply. */
export interface PostingInfo {
  readAt: number;
  description: string;
  poster?: { name: string; role?: string; profileUrl?: string; email?: string };
  shared?: boolean; // a post by someone passing the opening on, not by whoever is hiring
  companyUrl?: string; // the company's LinkedIn page
  applyUrl?: string; // the company's own form, when the job links to one
  applicants?: string; // in LinkedIn's words, e.g. "134 applicants"
  seniority?: string;
  employment?: string;
  industry?: string;
}

export interface CompanyPost {
  url: string;
  text: string;
  at?: number;
  hiring: boolean;
}

/** A company's public LinkedIn page, read signed-out. Everything here is as LinkedIn shows it. */
export interface CompanyPage {
  id: string; // the page's address
  name: string;
  website?: string;
  industry?: string;
  size?: string;
  headquarters?: string;
  founded?: string;
  type?: string;
  about?: string;
  people: { name: string; role?: string; profileUrl: string }[]; // the few LinkedIn shows publicly
  posts: CompanyPost[];
  readAt: number;
}

export interface DiscoveredJob {
  id: string; // `${source}:${sourceId}`
  source: JobSource;
  sourceLabel: string; // shown as credit, e.g. "Remotive"
  sourceUrl?: string; // link back to the source when url points elsewhere
  kind?: 'job' | 'company'; // 'company' = hiring, but no public board to list roles from
  title: string;
  company: string;
  location: string;
  remote: boolean;
  url: string; // the original posting; apply buttons always go here
  postedAt?: number;
  salary?: string;
  tags: string[];
  snippet?: string;
  internship?: boolean;
  distanceKm?: number; // from the search city, when both are known
  applyVia?: 'ats' | 'naukri' | 'internshala' | 'linkedin' | 'indeed' | 'unstop' | 'site';
  teamSize?: number; // when the source knows it (YC)
  smallTeamReason?: string; // e.g. "YC W24 · 18 people"
  score: number; // 0-100 match with the user's roles and skills
  baseScore?: number; // the score before the full description was read
  matchReasons: string[];
  status: 'new' | 'saved' | 'applying' | 'applied' | 'dismissed';
  firstSeenAt: number;
  appliedAt?: number;
  nudgedAt?: number; // when we suggested messaging someone after applying
  screenedAt?: number; // when the listing was read and checked for scam signs
  scamLevel?: 'clear' | 'caution' | 'risk';
  scamNote?: string; // the worst finding, with the words that triggered it
  region?: 'india' | 'abroad';
  openTo?: 'india' | 'anywhere' | 'unclear' | 'limited'; // who can take it, from what the listing says; 'limited' = other countries only
  companySize?: string; // as the site gives it, e.g. "11 to 50 people"
  applicants?: number; // so far, when the site says
  record?: string; // Internshala: the company's hiring record there, once checked
  posting?: PostingInfo; // LinkedIn jobs and hiring posts
}

export interface AtsBoardProbe {
  id: string; // normalised company key
  company: string;
  ats?: 'greenhouse' | 'lever' | 'ashby';
  slug?: string;
  found: boolean;
  checkedAt: number;
}

export interface FingerprintSighting {
  jobId: string;
  source: string; // site the job was seen on; reposts are only counted within one site
  company: string;
  postedAt?: number; // best estimate of the posting date when last seen
  seenAt: number;
}

export interface JobFingerprint {
  hash: string; // SHA-256 of the normalised description
  firstSeen: number;
  lastSeen: number;
  reposts: number; // times a known job came back with a newer posting date
  sightings: FingerprintSighting[];
}

export interface SourceFetch {
  id: string; // source name
  fetchedAt: number;
  count: number;
  error?: string;
  limited?: boolean; // the site asked Hirivo to slow down before it had finished
  jobs?: import('../services/discover/types').RawJob[]; // the answer, for sites asked only a few times a day
  search?: string; // what was asked for, to tell whether older results still answer it
}

/** The search now running, or the last one. One row, so every screen shows the same thing. */
export interface SearchRun {
  id: 'current';
  startedAt: number;
  updatedAt: number; // refreshed every few seconds; a run that stops updating has died
  finishedAt?: number;
  phase: 'searching' | 'checking' | 'companies' | 'posts' | 'done';
  sitesDone: number;
  sitesTotal: number;
  found: number;
  added: number;
  flagged: number;
  started: number; // matches handed to Automation
  error?: string;
}

export interface WatchedRole {
  id: string;
  title: string;
  location: string;
  url: string;
  publishedAt?: string; // ISO
}

export interface WatchlistCompany {
  id: string; // `${ats}:${slug}`
  name: string;
  ats: 'greenhouse' | 'lever' | 'ashby';
  slug: string;
  addedAt: number;
  lastCheckedAt?: number;
  status: 'ok' | 'not_found' | 'error' | 'pending';
  roles: WatchedRole[];
  newRoleIds: string[]; // roles first seen on the latest check, cleared when viewed
  roleCountHistory: { at: number; count: number }[]; // hiring pulse, newest last
}

export interface OutreachRecord {
  id: string; // UUID
  jobId: string;
  companyName: string;
  jobTitle: string;
  recipientName: string;
  recipientEmail: string;
  contactType: 'WARM_CONNECTION' | 'ALUMNI' | 'COLD_HIRING_MGR';
  channel?: 'email' | 'linkedin';
  emailSubject: string;
  emailBody: string;
  linkedInNote: string;
  factsCited: string[];
  gmailDraftId?: string;
  gmailThreadId?: string;
  status: 'DRAFT_CREATED' | 'SENT' | 'FOLLOWUP_1_DUE' | 'FOLLOWUP_2_DUE' | 'REPLIED' | 'CLOSED';
  followupsDone?: number; // 0, 1 or 2
  interviewPack?: InterviewPack;
  notifiedStage?: number; // last follow-up stage we sent a notification for
  createdAt: number;
  followup1Date: number; // +4 days
  followup2Date: number; // +9 days
  repliedAt?: number;
  notes?: string;
  autopilot?: boolean; // sent by Autopilot, which also sends its follow-ups
}

export interface VoiceProfile {
  id: string; // 'default'
  samples: string[];
  avgSentenceLength: number;
  contractionRatio: number;
  preferredGreeting: string;
  preferredSignoff: string;
  toneSummary: string;
  updatedAt: number;
}

export interface LLMCacheItem {
  hashKey: string;
  response: string;
  model: string;
  createdAt: number;
  expiresAt: number;
}

export interface OpenAsk {
  label: string;
  kind: string;
  options: string[];
  field?: ProfileField; // the profile detail it asks for
}

/** One job handed to Autopilot: research, checks, emails and the application, start to finish. */
export interface AutopilotJob {
  id: string;
  url: string; // the posting or application page
  title: string;
  company: string;
  companyDomain?: string;
  status: 'queued' | 'working' | 'needs-you' | 'done' | 'skipped' | 'failed';
  stage?: string; // what it is doing right now
  steps: { at: number; text: string; tone: 'ok' | 'caution' | 'risk' | 'neutral' }[];
  emailed: string[]; // addresses actually sent to
  applied?: boolean;
  needs?: string; // what the user has to do, when status is needs-you
  tabId?: number; // the application tab left open for the user
  asks?: OpenAsk[]; // questions the form still wants that the user can answer once, for every form
  asksOnly?: boolean; // nothing else is in the way, so an answer lets Hirivo finish
  force?: boolean; // run even if the checks say skip
  auto?: boolean; // taken from a search by "Take new matches by itself", not handed over by the user
  ready?: boolean; // everything is filled in and it waits for the user's yes or no
  declined?: boolean; // the user said no to submitting it: nothing more is done for this job
  solo?: boolean; // the user handed over just this one while Hirivo is paused
  formUrl?: string; // where the application form is, when it isn't on the posting
  watchTab?: number; // the tab it is being worked on in, for the user to watch
  progress?: { done: number; total: number; now?: string }; // the form being filled right now
  startsAt?: number; // when it is due to begin, while Hirivo waits between applications
  createdAt: number;
  updatedAt: number;
}

export interface UserSettings {
  id: string; // 'config'
  groqApiKey: string;
  geminiApiKey: string;
  openrouterApiKey: string;
  activeProvider: 'groq' | 'gemini' | 'openrouter';
  dailySendCap: number;
  todaySendCount: number;
  lastSendDate: string; // YYYY-MM-DD
  userFullName: string;
  userEmail: string;
  userPhone?: string;
  userCollege: string;
  preferredLocation?: string;
  workMode?: 'all' | 'remote' | 'onsite' | 'hybrid';
  earlyBirdAlerts?: boolean;
  skills?: string[];
  yearsExperience?: number;
  suggestedRoles?: { title: string; keywords: string[]; level: 'intern' | 'entry' | 'mid' | 'senior'; why: string }[];
  chosenRoles?: string[]; // titles the user picked from suggestedRoles
  locationPreference?: 'india' | 'remote' | 'anywhere';
  smallTeamsOnly?: boolean;
  autoFillForms?: boolean;
  setupDone?: boolean; // finished or skipped the first-run setup
  theme?: 'dark' | 'light' | 'system'; // dark is the default
  // Gmail power mode with the user's own OAuth client. Never exported.
  gmail?: {
    clientId: string;
    clientSecret: string;
    email: string;
    accessToken: string;
    expiresAt: number;
    refreshToken?: string;
    connectedAt: number;
    needsReconnect?: boolean;
  };
  linkedinUrl?: string;
  githubUrl?: string;
  portfolioUrl?: string;
  targetRoles?: string[];
  // Saved answers for application forms. Empty means "ask me": Fill leaves that question for the user.
  currentCompany?: string;
  currentTitle?: string;
  degree?: string;
  graduationYear?: string;
  country?: string; // country of residence
  authorizedCountries?: string; // comma-separated countries the user may work in without sponsorship
  noticePeriod?: string;
  currentCtc?: string;
  expectedCtc?: string;
  earliestStart?: string;
  willingToRelocate?: 'yes' | 'no';
  howDidYouHear?: string;
  languages?: string; // comma-separated
  acceptRoutine?: boolean; // standing permission: privacy notices and "my answers are true" boxes, nothing else
  eeoDecline?: boolean; // answer diversity questions with "decline to self-identify"
  // Campus and Indian-portal answers. Blank = derive from the resume where possible, else ask.
  major?: string; // branch / specialisation
  cgpa?: string; // "8.6/10"
  tenthPercent?: string;
  twelfthPercent?: string;
  state?: string;
  postalCode?: string;
  address?: string;
  expectedStipend?: string; // ₹ per month
  availableMonths?: number; // internship availability
  search?: SearchProfile;
  matchKind?: 'internship' | 'fulltime'; // which matches to show; unset = both
  messageLength?: 'brief' | 'standard'; // how long messages to connections are (default standard)
  autopilot?: {
    enabled: boolean;
    sendEmails: boolean; // to verified addresses only, through the user's Gmail
    autoSubmit?: boolean; // submit without asking. Off by default: every application waits for the user's yes
    peoplePerCompany: number; // 1-5
    linkedinNotes?: boolean; // prepare LinkedIn notes for the user to send (default on)
    autoApply?: boolean; // hand new matches from each search to Autopilot
    minScore?: number; // the lowest match score handed over automatically (default 60)
    jobKind?: 'internship' | 'fulltime'; // take only these; unset = whatever the search finds
    watch?: boolean; // open each application in a tab the user can watch, filled in at a readable pace (default on)
    dailyLimit?: number; // most jobs handed over automatically per day, 1-100 (default 100)
  };
}

/** A LinkedIn note Hirivo prepared; the user opens the profile, pastes it and presses Send. */
export interface LinkedInTask {
  id: string; // `${jobId}|${profileUrl}`
  jobId: string;
  company: string;
  jobTitle: string;
  name: string;
  role?: string;
  profileUrl: string;
  note: string;
  audience: string;
  status: 'todo' | 'sent' | 'skipped';
  createdAt: number;
  doneAt?: number;
  autopilot?: boolean;
}

/** An answer the user typed on an application form, reused when another form asks the same. */
export interface AnswerMemory {
  id: string; // the question's words, normalised
  label: string;
  value: string | string[];
  savedAt: number;
  corrected?: boolean; // the user changed what Hirivo had filled in, so this comes before the profile
  field?: ProfileField; // the profile detail it answers
  example?: string; // written for this one company: shows how the user writes, never reused as an answer
}

/** A company's own job board, learned from a link in a list, a post or a job site, and read directly from then on. */
export interface CompanyBoard {
  id: string; // `${ats}:${slug}`
  ats: BoardAts;
  slug: string;
  name?: string;
  seenIn: string; // where the link was, e.g. "Hacker News"
  addedAt: number;
  checkedAt?: number;
  misses: number; // times in a row it was gone or empty
  hits: number; // roles it has given that fit the user
  jobs?: import('../services/discover/types').RawJob[]; // its open roles that someone in India could take
}
export type BoardAts = 'greenhouse' | 'lever' | 'ashby' | 'recruitee' | 'personio' | 'workable' | 'smartrecruiters' | 'teamtailor';

export class HirivoDatabase extends Dexie {
  resumes!: EntityTable<ResumeRecord, 'id'>;
  facts!: EntityTable<ResumeFact, 'id'>;
  connections!: EntityTable<LinkedInConnection, 'id'>;
  jobs!: EntityTable<JobSnapshot, 'id'>;
  watchlist!: EntityTable<WatchlistCompany, 'id'>;
  resumeFiles!: EntityTable<ResumeFile, 'id'>;
  discovered!: EntityTable<DiscoveredJob, 'id'>;
  atsProbes!: EntityTable<AtsBoardProbe, 'id'>;
  sourceFetches!: EntityTable<SourceFetch, 'id'>;
  fingerprints!: EntityTable<JobFingerprint, 'hash'>;
  daily!: EntityTable<DailyPicks, 'date'>;
  outreach!: EntityTable<OutreachRecord, 'id'>;
  voiceProfiles!: EntityTable<VoiceProfile, 'id'>;
  llmCache!: EntityTable<LLMCacheItem, 'hashKey'>;
  settings!: EntityTable<UserSettings, 'id'>;
  autopilot!: EntityTable<AutopilotJob, 'id'>;
  linkedinTasks!: EntityTable<LinkedInTask, 'id'>;
  searchRun!: EntityTable<SearchRun, 'id'>;
  companyPages!: EntityTable<CompanyPage, 'id'>;
  answers!: EntityTable<AnswerMemory, 'id'>;
  boards!: EntityTable<CompanyBoard, 'id'>;

  constructor() {
    super('HirivoDB');
    this.version(2).stores({
      resumes: 'id, uploadedAt',
      facts: 'id, category, verified',
      connections: 'id, fullName, companyNormalized, connectedOn',
      jobs: 'id, url, company, analyzedAt, fitScore',
      opportunities: 'id, companyName, workMode, companyTier, selected, applied, discoveredAt',
      outreach: 'id, jobId, companyName, status, createdAt, followup1Date, followup2Date',
      voiceProfiles: 'id, updatedAt',
      llmCache: 'hashKey, expiresAt',
      settings: 'id',
    });
    // v3: the hardcoded "opportunities" radar is gone; the watchlist reads real ATS feeds.
    this.version(3).stores({
      opportunities: null,
      watchlist: 'id, ats, addedAt, lastCheckedAt',
    });
    // v4: resume file upload and the Discover feed.
    this.version(4).stores({
      resumeFiles: 'id',
      discovered: 'id, source, status, score, firstSeenAt, company',
      atsProbes: 'id, checkedAt',
      sourceFetches: 'id',
    });
    // v5: repost fingerprints for the Scam Shield.
    this.version(5).stores({
      fingerprints: 'hash, lastSeen',
    });
    // v6: Daily 5 picks, one row per local day.
    this.version(6).stores({
      daily: 'date',
    });
    // v7: Autopilot queue.
    this.version(7).stores({
      autopilot: 'id, status, createdAt',
    });
    // v8: LinkedIn notes waiting for the user to send.
    this.version(8).stores({
      linkedinTasks: 'id, status, jobId, profileUrl, createdAt',
    });
    // v9: progress of the running search.
    this.version(9).stores({ searchRun: 'id' });
    // v10: public LinkedIn company pages for the companies in the user's matches.
    this.version(10).stores({ companyPages: 'id, readAt' });
    // v11: answers the user gave on forms, and company job boards learned from links.
    this.version(11).stores({ answers: 'id, savedAt', boards: 'id, ats, checkedAt' });
  }
}

export const db = new HirivoDatabase();
