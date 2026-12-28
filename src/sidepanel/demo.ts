// Dev-only sample data so the side panel can be previewed in a normal browser tab
// (npm run dev:preview, then open /sidepanel.html?demo). Never imported in production builds.
import { db } from '../db';
import { patchSettings } from '../db/settings';

export const DEMO_PAGE = { tabId: -1, url: 'https://www.linkedin.com/jobs/view/4040404040', host: 'linkedin.com' };

export async function seedDemo() {
  if (await db.discovered.get('linkedin:4400000001')) return;
  const now = Date.now();
  const day = 86_400_000;
  await patchSettings({
    userFullName: 'Aarav Mehta',
    groqApiKey: 'demo',
    setupDone: !location.search.includes('view=setup'),
    targetRoles: ['ai', 'machine learning', 'ml', 'llm'],
    chosenRoles: ['AI Intern', 'Machine Learning Intern', 'Generative AI Intern'],
    search: { jobType: location.search.includes('internonly') ? 'internship' : 'both', workModes: ['remote'], experience: 'fresher', city: '', scope: 'india', radiusKm: 25, postedWithinDays: 7 },
    autopilot: { enabled: location.search.includes('on'), sendEmails: true, peoplePerCompany: 2, autoApply: true, dailyLimit: 40 },
    suggestedRoles: [{ title: 'Frontend Engineer', keywords: ['frontend', 'react'], level: 'entry', why: 'React performance work.' }],
    skills: ['Python', 'PyTorch', 'React', 'TypeScript', 'SQL'],
    userCollege: 'Riverside Institute of Technology',
    degree: 'B.Tech, Computer Science',
    graduationYear: '2028',
    earliestStart: '2 weeks',
    availableMonths: 6,
    githubUrl: 'https://github.com/example',
    locationPreference: 'india',
  });
  await db.facts.bulkPut([
    { id: 'FACT-01', category: 'METRIC', claim: 'Cut checkout page load time 38% by moving to React Server Components', sourceSnippet: '', verified: true },
    { id: 'FACT-03', category: 'PROJECT', claim: 'Built a retrieval chatbot in Python that answers questions from 1,200 course notes', sourceSnippet: '', verified: true },
    { id: 'FACT-04', category: 'METRIC', claim: 'Trained an image classifier in PyTorch that reached 94% accuracy', sourceSnippet: '', verified: true },
    { id: 'FACT-02', category: 'PROJECT', claim: 'Built an open-source UPI payment status tracker with 1.2k GitHub stars', sourceSnippet: '', verified: true },
  ]);
  await db.jobs.put({
    id: 'linkedin:4040404040',
    url: DEMO_PAGE.url,
    title: 'Frontend Engineer II, Payments',
    company: 'Razorpay',
    companyDomain: 'razorpay.com',
    location: 'Bengaluru (Hybrid)',
    description: 'Demo job description '.repeat(20),
    postedDate: '2 weeks ago',
    atsType: 'greenhouse',
    atsPublishedAt: new Date(now - 12 * day).toISOString(),
    ghostScore: 8,
    ghostReasons: ["Listed on Razorpay's Greenhouse board right now.", "Posted 12 days ago on the company's board."],
    scamLevel: 'clear',
    scamFindings: [],
    legitScore: 100,
    legitDetails: { domainAgeDays: 4300, hasMx: true, mailProvider: 'Google Workspace', isFreeEmail: false },
    fitScore: 63,
    fitVerdict: 'MODERATE_FIT',
    honestAdvice: 'You meet 2 of 3 must-haves. Biggest gap: TypeScript at scale across a large codebase. A small project that proves it would change this conversation.',
    fitEvidence: [
      { id: 'R1', text: 'Strong React performance work', kind: 'must', factId: 'FACT-01', reason: 'Cut checkout load time 38% with Server Components.', met: true },
      { id: 'R2', text: 'Experience with payments products', kind: 'must', factId: 'FACT-02', reason: 'Built a public UPI payment status tracker.', met: true },
      { id: 'R3', text: 'TypeScript at scale across a large codebase', kind: 'must', factId: null, reason: 'Your TypeScript work is a solo project.', met: false },
      { id: 'R4', text: 'Design systems experience', kind: 'nice', factId: null, reason: 'Nothing in your resume shows this yet.', met: false },
      { id: 'R5', text: 'Testing with Jest or Playwright', kind: 'nice', factId: 'SKILLS', reason: 'Listed in skills, no project shows it.', met: true },
    ],
    analyzedAt: now,
  });
  await db.watchlist.bulkPut([
    {
      id: 'greenhouse:razorpaysoftwareprivatelimited', name: 'Razorpay', ats: 'greenhouse', slug: 'razorpaysoftwareprivatelimited', addedAt: now, lastCheckedAt: now - 2 * 3600_000, status: 'ok',
      roles: [
        { id: '1', title: 'Frontend Engineer II', location: 'Bengaluru', url: 'https://example.com', publishedAt: new Date(now - day).toISOString() },
        { id: '2', title: 'Senior Full Stack Engineer', location: 'Bengaluru', url: 'https://example.com', publishedAt: new Date(now - 9 * day).toISOString() },
        { id: '3', title: 'Product Designer', location: 'Bengaluru', url: 'https://example.com', publishedAt: new Date(now - 20 * day).toISOString() },
      ],
      newRoleIds: ['1'], roleCountHistory: [{ at: now - 25 * day, count: 21 }, { at: now, count: 26 }],
    },
    { id: 'lever:cred', name: 'CRED', ats: 'lever', slug: 'cred', addedAt: now, lastCheckedAt: now - 2 * 3600_000, status: 'ok', roles: [{ id: '4', title: 'Frontend Engineer', location: 'Bengaluru', url: 'https://example.com', publishedAt: new Date(now - 4 * day).toISOString() }], newRoleIds: [], roleCountHistory: [] },
  ]);
  await db.outreach.bulkPut([
    {
      id: 'o1', jobId: 'x', companyName: 'Zeta', jobTitle: 'Frontend Engineer', recipientName: 'Neha Rao', recipientEmail: 'neha@zeta.tech', contactType: 'COLD_HIRING_MGR', channel: 'email',
      emailSubject: 'Checkout speed at Zeta', emailBody: 'Hi Neha…', linkedInNote: '', factsCited: ['FACT-01'], status: 'SENT',
      createdAt: now - 5 * day, followup1Date: now - day, followup2Date: now + 4 * day, followupsDone: 0,
    },
    {
      id: 'o2', jobId: 'y', companyName: 'Atlan', jobTitle: 'Full Stack Engineer', recipientName: 'Kabir Shah', recipientEmail: '', contactType: 'WARM_CONNECTION', channel: 'linkedin',
      emailSubject: 'LinkedIn note', emailBody: '…', linkedInNote: '', factsCited: [], status: 'REPLIED',
      createdAt: now - 3 * day, followup1Date: now + day, followup2Date: now + 6 * day, followupsDone: 0, repliedAt: now - day,
    },
  ]);

  // Made-up companies: the demo shows the interface, not real employers' listings.
  const match = (n: number, title: string, company: string, score: number, hours: number, over: object = {}) => ({
    id: `linkedin:440000000${n}`, source: 'linkedin' as const, sourceLabel: 'LinkedIn', kind: 'job' as const, title, company, location: 'Remote (India)', remote: true,
    url: `https://www.linkedin.com/jobs/view/440000000${n}/`, postedAt: now - hours * 3600_000, tags: [], internship: true, score, matchReasons: ['Title matches “ai”', 'Uses python, react'],
    status: 'new' as const, firstSeenAt: now, screenedAt: now, scamLevel: 'clear' as const, ...over,
  });
  const known = (n: number, fullName: string, position: string, company: string, over: object = {}) => ({ id: `demo-${n}`, firstName: fullName.split(' ')[0], lastName: fullName.split(' ')[1], fullName, company, companyNormalized: company.toLowerCase(), position, email: '', connectedOn: '02 Aug 2026', url: `https://www.linkedin.com/in/example-${n}`, ...over });
  await db.connections.bulkPut([
    known(1, 'Tara Menon', 'Co-founder & CTO', 'Nimbus Labs', { email: 'tara@nimbuslabs.example', emailFrom: 'file', connectedOn: '14 Mar 2024', headline: 'Co-founder & CTO at Nimbus Labs | Support tools that read the docs' }),
    known(2, 'Rohan Gupta', 'Talent Acquisition Specialist', 'Orbit Health'),
    known(3, 'Dev Khanna', 'Founder', 'Lantern Studio'),
    known(4, 'Aisha Khan', 'Head of Machine Learning', 'Copperleaf Retail', { connectedOn: '09 Jan 2025', lastTalked: now - 200 * day }),
    known(5, 'Neil Dsouza', 'Software Engineer', 'Tessel'),
    known(6, 'Kavya Nair', 'Student', 'City College'),
    known(7, 'Imran Sheikh', '', ''),
    known(8, 'Leela Bose', '', ''),
  ]);
  await db.discovered.bulkPut([
    match(1, 'AI/ML Intern', 'Nimbus Labs', 92, 3, { salary: '₹25,000/month', smallTeamReason: 'YC W25 · 14 people', posting: { readAt: now, description: 'Help us build and evaluate language-model features used by support teams.\n\nYou know Python and have shipped a project with an LLM.\n\nQuestions? Write to talent@nimbuslabs.example.', poster: { name: 'Tara Menon', role: 'Co-founder & CTO at Nimbus Labs', profileUrl: 'https://www.linkedin.com/in/example-1' }, companyUrl: 'https://www.linkedin.com/company/nimbus-labs/', applicants: '37 applicants', seniority: 'Internship', employment: 'Internship', industry: 'Software Development' } }),
    match(2, 'Generative AI Intern', 'Orbit Health', 86, 9, { posting: { readAt: now, description: 'What you will do\n• Fine-tune language models on de-identified clinical notes\n• Write tests\nWhat we look for\n• Experience with Python and PyTorch' } }),
    match(3, 'Machine Learning Intern, Search', 'Tessel', 81, 26, { salary: '₹20,000/month', posting: { readAt: now, description: 'Responsibilities\n• Improve ranking models for product search in Python\n• Label and clean search data' } }),
    match(4, 'AI Research Intern', 'Quill & Co', 74, 50, { scamLevel: 'caution', scamNote: 'Contact email hr.quill@gmail.com is a personal address, not a company one.' }),
    match(5, 'AI Internship with Certificate', 'SkillRise Edu', 70, 5, { scamLevel: 'risk', scamNote: 'Asks you to pay: “certificate fee of Rs 1,499”. Real employers never charge candidates.' }),
    match(6, 'LLM Engineering Intern', 'Harbor AI', 78, 30, { status: 'applied', appliedAt: now - 3600_000 }),
    match(7, 'Applied AI Intern', 'Lattice Foods', 69, 60, { status: 'saved' }),
    match(8, 'AI Engineering Intern', 'Fjord Robotics', 80, 40, { id: 'startups:8', source: 'startups', sourceLabel: 'Seedcamp startups', url: 'https://jobs.example.com/fjord/8', location: 'Anywhere', region: 'abroad', openTo: 'anywhere', teamSize: 10, companySize: '1 to 10 people', smallTeamReason: 'Pre-seed · 1 to 10 people' }),
    match(9, 'Machine Learning Intern', 'Maple Health', 72, 90, { id: 'workable:9', source: 'workable', sourceLabel: 'Workable', url: 'https://jobs.example.com/maple/9', location: 'Remote', region: 'abroad', openTo: 'unclear' }),
    match(10, 'AI Intern', 'Alder Bank', 40, 70, { id: 'github:10', source: 'github', sourceLabel: 'Student internship list', url: 'https://jobs.example.com/alder/10', location: 'Toronto, Canada', region: 'abroad', openTo: 'limited' }),
    match(11, 'Python and AI Intern', 'Banyan Works', 75, 20, { id: 'internshala:11', source: 'internshala', sourceLabel: 'Internshala', url: 'https://internshala.com/internship/detail/example-11', region: 'india', openTo: 'india', applicants: 18, record: 'On Internshala since May 2023: 6 listings, 4 hired.' }),
    match(12, 'Generative AI Intern', 'Juniper Labs', 76, 28, { id: 'posts:12', source: 'posts', sourceLabel: 'LinkedIn post', url: 'https://www.linkedin.com/posts/example_hiring-aiintern-activity-7540000000000000012-abcd', region: 'india', openTo: 'india', posting: { readAt: now, description: 'We are hiring a Generative AI Intern at Juniper Labs. Remote, six months, paid. DM me with something you built.', poster: { name: 'Isha Varma', profileUrl: 'https://www.linkedin.com/in/example-12' } } }),
    match(13, 'Machine Learning Engineer', 'Tessel', 83, 6, { internship: false, tags: ['python'], salary: '₹14-20 LPA', matchReasons: ['Title matches “machine learning”', 'Uses python'] }),
    match(14, 'Junior AI Engineer', 'Copperleaf Retail', 77, 22, { internship: false, matchReasons: ['Title matches “ai”', 'Junior-friendly title'] }),
    match(15, 'LLM Engineer', 'Quill & Co', 62, 45, { internship: false, matchReasons: ['Close to your role: “llm”'] }),
  ]);
  await db.answers.bulkPut([{ id: 'portfolio of ml work', label: 'Link to your best ML project', value: 'https://github.com/aarav/rag-notes', savedAt: now }, { id: 'weekend', label: 'Can you join a weekend hackathon?', value: 'Yes', savedAt: now - day }]);
  const step = (min: number, text: string, tone: 'ok' | 'neutral' | 'caution' = 'ok') => ({ at: now - min * 60_000, text, tone });
  const auto = (id: string, company: string, title: string, status: 'needs-you' | 'working' | 'done', min: number, over: object = {}) => ({ id, url: `https://example.com/${id}`, title, company, status, steps: [step(min + 2, `Read “${title}” at ${company}.`), step(min + 1, 'No scam signs. Fit 78%.')], emailed: [], createdAt: now - min * 60_000, updatedAt: now - min * 60_000, ...over });
  await db.autopilot.bulkPut([
    auto('demo-1', 'Paperkite', 'AI Intern', 'needs-you', 14, { needs: 'Tick the consent box, then press Submit', asks: [{ label: 'How many hours a week can you work during term?', kind: 'text', options: [] }, { label: 'Do you have your own laptop?', kind: 'radio', options: ['Yes', 'No'] }] }),
    auto('demo-ready', 'Lumen Studio', 'Applied AI Intern', 'needs-you', 3, { needs: 'Ready to submit', ready: true }),
    auto('demo-3', 'Northlake Labs', 'Machine Learning Intern', 'needs-you', 25, { needs: 'Answer 1 required question, then press Submit', asksOnly: true, asks: [{ label: 'How many hours a week can you work during term?', kind: 'text', options: [] }] }),
    auto('linkedin:4400000006', 'Harbor AI', 'LLM Engineering Intern', 'done', 60, { applied: true, emailed: ['maya@harbor.example'] }),
    ...(location.search.includes('on') ? [auto('demo-2', 'Finch', 'ML Intern', 'working', 1, { stage: 'Filling in the application', watchTab: 1, progress: { done: 7, total: 14, now: 'Why do you want to work on this?' } })] : []),
  ]);
  await db.outreach.put({
    id: 'o3', jobId: 'linkedin:4400000006', companyName: 'Harbor AI', jobTitle: 'LLM Engineering Intern', recipientName: 'Maya Iyer', recipientEmail: 'maya@harbor.example', contactType: 'COLD_HIRING_MGR', channel: 'email',
    emailSubject: 'LLM internship', emailBody: 'Hi Maya…', linkedInNote: '', factsCited: ['FACT-01'], status: 'SENT', createdAt: now - 3600_000, followup1Date: now + 4 * day, followup2Date: now + 9 * day, followupsDone: 0, autopilot: true,
  });
  await db.linkedinTasks.put({ id: 'demo|maya', jobId: 'linkedin:4400000006', company: 'Harbor AI', jobTitle: 'LLM Engineering Intern', name: 'Maya Iyer', role: 'Co-founder', profileUrl: 'https://www.linkedin.com/in/example', note: "Hi Maya, I'm applying for the LLM Engineering Intern role at Harbor AI. I cut checkout page load time 38%. Would love to connect.", audience: 'founder', status: 'todo', createdAt: now - 3600_000 });
  await db.companyPages.put({ id: 'https://www.linkedin.com/company/nimbus-labs/', name: 'Nimbus Labs', website: 'https://nimbuslabs.example', industry: 'Software Development', size: '11-50 employees', headquarters: 'Bengaluru, Karnataka', founded: '2024', type: 'Privately Held', about: 'Nimbus Labs helps support teams answer faster.', people: [{ name: 'Ravi Pillai', profileUrl: 'https://www.linkedin.com/in/example-9' }], readAt: now, posts: [{ url: 'https://www.linkedin.com/posts/nimbus-labs_activity-1', text: "We're hiring AI/ML interns for January. Remote, paid, six months. Tell us about something you built.", at: now - 2 * day, hiring: true }] });
  // Fresh, so the demo doesn't start a live search over its own sample jobs.
  await db.sourceFetches.put({ id: 'linkedin', fetchedAt: now, count: 7 });
}
