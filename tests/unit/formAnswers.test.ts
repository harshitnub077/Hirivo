// How written answers are made: the right facts per question, a check for claims and for
// machine-sounding habits, one rewrite, and nothing unsupported left in.
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const calls: { messages: { role: string; content: string }[] }[] = [];
let replies: unknown[] = [];
vi.mock('../../src/llm/router', () => ({ routeLLMRequest: vi.fn(async (r: any) => (calls.push(r), { content: JSON.stringify(replies.shift() ?? { answers: [] }), model: 'test' })) }));

import { db } from '../../src/db';
import { patchSettings } from '../../src/db/settings';
import { answerFormQuestions, coverLetterFile, factsFor, finishAnswer } from '../../src/services/formAnswers';
import { rememberAnswers, savedAnswers } from '../../src/services/answerMemory';
import { plainWords, toneIssues } from '../../src/services/humanTone';
import type { AskQuestion } from '../../src/content/profileTypes';

const fact = (n: number, claim: string) => ({ id: `FACT-0${n}`, claim, category: 'PROJECT' as const, sourceSnippet: claim, verified: true });
const FACTS = [
  fact(1, 'Built a RAG chatbot in Python over 12,000 college documents'),
  fact(2, 'Led a team of 4 to win the Smart India Hackathon 2025'),
  fact(3, 'Cut the training time of an image classifier by 40% with mixed precision'),
];
const q = (id: string, label: string, over: Partial<AskQuestion> = {}): AskQuestion => ({ id, kind: 'textarea', label, options: [], ...over });
const ask = (questions: AskQuestion[]) => answerFormQuestions({ job: { title: 'AI Intern', company: 'Kettle', url: 'https://jobs.lever.co/kettle/1/apply', description: 'You will build RAG search in Python.' }, questions });

beforeEach(async () => {
  calls.length = 0;
  replies = [];
  await Promise.all([db.facts.clear(), db.answers.clear(), db.discovered.clear(), db.jobs.clear()]);
  await db.facts.bulkPut(FACTS);
  await db.resumes.put({ id: 'primary', fileName: 'r.pdf', rawText: 'Aarav Mehta aarav@example.com +91 98765 43210. Python, PyTorch. 2 years of Python.', uploadedAt: 1, wordCount: 9 });
  await patchSettings({ groqApiKey: 'k', userFullName: 'Aarav Mehta', skills: ['Python', 'PyTorch'] });
});

describe('choosing what to say', () => {
  it('leads each question with the facts that fit it, and not the same one twice', () => {
    const lead = factsFor([q('a', 'Tell us about a RAG or Python project'), q('b', 'Describe a time you led a team'), q('c', 'Skill?', { options: ['Yes', 'No'] })], FACTS, 'RAG search in Python');
    expect(lead.a[0]).toBe('FACT-01');
    expect(lead.b[0]).toBe('FACT-02');
    expect(lead.c).toBeUndefined();
  });
  it('gives the writer the whole job description Hirivo already has, and no contact details', async () => {
    await db.discovered.put({ id: 'x', source: 'watchlist', sourceLabel: '', title: 'AI Intern', company: 'Kettle Labs', location: '', remote: true, url: 'https://jobs.lever.co/kettle/1', tags: [], score: 80, matchReasons: [], status: 'new', firstSeenAt: 1, posting: { readAt: 1, description: `Long description. ${'You will evaluate retrieval quality. '.repeat(10)}` } } as any);
    await ask([q('a', 'Why this role?')]);
    const sent = calls[0].messages[1].content;
    expect(sent).toContain('evaluate retrieval quality');
    expect(sent).toContain('AI Intern at Kettle Labs');
    expect(sent).not.toMatch(/aarav@example|98765/);
  });
});

describe('checking and rewriting', () => {
  const GOOD = 'Search over messy documents is what I spent last semester on. I built a RAG chatbot in Python over 12,000 college documents [FACT-01]. Kettle needs the same thing at a larger scale, and I want to see what breaks.';
  it('sends back a machine-sounding, unsupported answer once, and keeps the better one', async () => {
    replies = [{ answers: [{ id: 'a', answer: 'As a passionate engineer, I am thrilled to apply. I built a Kubernetes platform for 900 users.' }] }, { answers: [{ id: 'a', answer: GOOD }] }];
    const r = await ask([q('a', 'Why do you want to work here?')]);
    expect(calls).toHaveLength(2);
    expect(calls[1].messages.at(-1)!.content).toMatch(/isn’t backed by the facts/);
    expect(r.answers.a).toMatch(/^Search over messy documents/);
    expect(r.answers.a).not.toMatch(/FACT/);
  });
  it('doesn’t ask twice when the first answer is fine', async () => {
    replies = [{ answers: [{ id: 'a', answer: GOOD }] }];
    await ask([q('a', 'Why do you want to work here?')]);
    expect(calls).toHaveLength(1);
  });
  it('cuts what is still unsupported, and returns nothing rather than a stub', async () => {
    const bad = { answers: [{ id: 'a', answer: 'I managed 50 engineers at Google for 9 years.' }] };
    replies = [bad, bad];
    expect((await ask([q('a', 'Tell us about yourself')])).answers.a).toBeNull();
  });
  it('wants a different story when two answers cite the same fact', async () => {
    const same = 'It came down to retrieval. I built a RAG chatbot in Python over 12,000 college documents [FACT-01]. Chunk size mattered more than the model did, which surprised me.';
    replies = [{ answers: [{ id: 'a', answer: same }, { id: 'b', answer: same }] }, { answers: [] }];
    await ask([q('a', 'Describe a project'), q('b', 'Describe a hard problem')]);
    expect(calls[1].messages.at(-1)!.content).toMatch(/id b:[\s\S]*same story/);
    expect(calls[1].messages.at(-1)!.content).not.toMatch(/id a:/);
  });
  it('blanks a short answer whose number appears nowhere in the resume', () => {
    expect(finishAnswer(q('a', 'Years of Python', { kind: 'text' }), '5 years', FACTS, 'Kettle', '', '2 years of Python')).toBeNull();
    expect(finishAnswer(q('a', 'Years of Python', { kind: 'text' }), '2 years', FACTS, 'Kettle', '', '2 years of Python')).toBe('2 years');
  });
  it('splits a long form into several requests', async () => {
    await ask(Array.from({ length: 17 }, (_, i) => q(`q${i}`, `Skill ${i}`, { kind: 'text' })));
    expect(calls).toHaveLength(3);
  });
});

describe('sounding like a person', () => {
  it('names what gives a text away', () => {
    const text = 'As a dedicated student, I am excited to join. I built this. I tested this. I shipped this. I ran it. I like it. I fixed it. This was not only fun but also a valuable experience.';
    const issues = toneIssues(text).join(' | ');
    for (const re of [/As a/, /naming the feeling/, /not only/, /valuable experience/, /fewer sentences with “I”/]) expect(issues).toMatch(re);
    expect(toneIssues('Retrieval was the hard part. We had 12,000 scanned pages and half of them were sideways. I wrote a rotation check first, because nothing else mattered until text came out readable.')).toEqual([]);
  });
  it('fixes the small things itself and keeps the meaning', () => {
    expect(plainWords('I utilized Redis — a cache — in order to cut load! Additionally, it was robust.')).toBe('I used Redis, a cache, to cut load. It was reliable.');
    expect(plainWords('Node.js and e.g. redis stay as they are.')).toBe('Node.js and e.g. redis stay as they are.');
  });
});

describe('cover letters and memory', () => {
  it('makes a Word file from a grounded letter, and none when too little is left', async () => {
    const text = `Dear hiring team,\n\n${'The role is about finding the right page quickly, and that is the part of search I enjoy most. '.repeat(4)}I built a RAG chatbot in Python over 12,000 college documents [FACT-01].\n\nBest,\nAarav Mehta`;
    replies = [{ text }];
    const f = await coverLetterFile({ title: 'AI Intern', company: 'Kettle', description: 'RAG', url: 'https://x.dev/1' });
    expect(f?.name).toBe('Cover letter - Kettle.docx');
    expect(f!.data.length).toBeGreaterThan(500);
    replies = [{ text: 'Hello.' }];
    expect(await coverLetterFile({ title: 'AI Intern', company: 'Kettle', description: 'RAG', url: 'https://x.dev/1' })).toBeUndefined();
  });
  it('keeps one answer per question, the latest', async () => {
    await rememberAnswers([{ label: 'T-shirt size?', value: 'M' }], 1);
    await rememberAnswers([{ label: 'T-Shirt size', value: 'L' }, { label: 'Empty', value: '' }], 2);
    expect(await savedAnswers()).toEqual([{ label: 'T-Shirt size', value: 'L' }]);
  });
});
