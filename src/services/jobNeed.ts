// What a company needs from the person it is hiring, in the posting's own words, and what in the
// user's resume answers it. A message says this instead of a general pitch. Everything is quoted or
// trimmed from the posting; when nothing in it is usable, the message says nothing about it.
import type { ResumeFact } from '../db';
import { factSentence } from './people/linkedinNote';

export interface JobNeed {
  /** Fits after "The post asks for": "someone to build retrieval pipelines", "experience with PyTorch". */
  asksFor?: string;
  /** The user's own skills that the posting names, most prominent first. */
  skills: string[];
}

// Words that say nothing about the kind of work, so sharing them proves no connection.
const PLAIN = new Set(
  'a an the and or but of to in on at by for from with without into over under as is are was were be been being it its this that these those their our your my we you they who which what how when where all any each more most other some such than then so very can will would should may must not no up out about across through within while during per via etc also able need needs team teams work working works worked job role roles company companies people person candidate candidates intern interns internship internships student students year years month months week weeks day days hour hours time times new good strong great best high low key well based using used use uses user users help helped make made build built building create created develop developed design designed lead led improve improved experience experienced knowledge skills skill understanding ability including include includes ensure support provide join looking opportunity business customer customers client clients product products project projects environment like get take part first real world end full across level quality page load cut moving move reach reaching running run set small large multiple various across different core key general related relevant'.split(' ')
);
export const topicWords = (s: string) => new Set((s.toLowerCase().match(/[a-z][a-z0-9+#.]*[a-z0-9+#]|\b[cr]\b/g) || []).filter((w) => !PLAIN.has(w)).map((w) => (w.length > 4 ? w.replace(/(?:ies)$/, 'y').replace(/(?<=[a-z]{4})s$/, '') : w)));

const DUTY = /^(?:build|design|develop|deploy|train|fine-?tune|evaluate|analy[sz]e|create|write|implement|research|maintain|improve|integrate|optimi[sz]e|automate|prototype|experiment with|explore|run|conduct|test|debug|ship|own|clean|label|annotate|curate|collect|process|model|manage|support|assist(?: with| in)|help(?: us)?(?: to)?|work (?:on|with)|contribute to|prepare|produce|review|monitor|visuali[sz]e|edit|plan|translate|benchmark|scale|architect|investigate|engineer|deliver|lead|drive)\b/i;
const WANTS = /^(?:(?:a |an )?(?:strong|good|solid|basic|working|hands-on|practical|proven|prior|some|deep|sound|excellent)(?:,? and |,? | )?)*(?:experience|knowledge|understanding|familiarity|proficiency|background|grasp|foundation|fundamentals)\b.{0,3}(?:in|with|of|on)?\b/i;
// About the company, the offer or the person's manner, not the work.
const NOT_WORK = /\b(?:salary|stipend|benefits?|perks|insurance|equal opportunity|diversity|inclusi\w+|disabilit\w+|visa|sponsorship|apply|application|resume|cv|interview|certificate|letter of recommendation|passionate|self-starter|team player|communication skills|attention to detail|fast-paced|stakeholders?|bachelor|master'?s|degree|gpa|years? of|\d+\+? years?|full[- ]time|part[- ]time|office|meetings?|culture|mission|values|hiring|understanding of (?:the )?(?:business|enterprise|company|industry)|policy|confidential\w*|other duties|as (?:needed|assigned|required))\b/i;
// Where a long line can end and still be a complete thought.
const STOPS = [/;\s/, /\s[–—-]\s/, /\.\s/, /,?\s(?:including|such as|e\.g\.|i\.e\.|like|using|leveraging|ensuring|so that|in order to|while|that|which|where|as well as|by|through|across)\s/, /,\s/, /\s(?:for|with|from|in|on)\s/];
// …and words no thought ends on.
const HANGING = /\b(?:and|or|to|of|for|with|the|a|an|in|on|from|our|your|its|their|emphasis|focus|decide|determine|identify|understand|ensure|help|based|used|uses|is|are|be|new|key)$/i;
const MAX = 78;

const tidy = (line: string) => line.replace(/^[\s•·▪●○*\-–—>✓✔\d.)(]+/, '').replace(/\s*\([^)]*\)/g, '').replace(/\s*\[[^\]]*\]/g, '').replace(/\s+/g, ' ').replace(/^(?:you(?:['’]ll| will)(?: get to)?|you(?:['’]d| would)|the intern will|the candidate will|responsibilities include|responsible for)\s*:?\s*/i, '').trim();

function shorten(s: string): string | undefined {
  const whole = s.replace(/[.;:,\s]+$/, '');
  let t = whole;
  for (const stop of STOPS) {
    if (t.length <= MAX) break;
    // The last place it can end that is short enough and still says something.
    let cut = -1;
    for (const m of t.matchAll(new RegExp(stop.source, 'gi'))) if (m.index > 26 && m.index <= MAX) cut = m.index;
    if (cut > 0) t = t.slice(0, cut).replace(/[.;:,\s]+$/, '');
  }
  if (t.length > MAX || HANGING.test(t) || t.split(' ').length < 3) return undefined;
  // A list that lost its end: "SQL, Python" → "SQL and Python".
  return /\s(?:and|or)\s/.test(t) ? t : t.replace(/,\s((?!from|to|with|in|on|for|by|at)[^,\s]+(?:\s[^,\s]+){0,2})$/, ' and $1');
}
// "Build LLM features" → "build LLM features"; "AWS deployments" keeps its capitals.
const lower = (s: string) => (/^[A-Z][a-z-]+(?:[\s,]|$)/.test(s) ? s[0].toLowerCase() + s.slice(1) : s);
/** Said to someone at the company: "help us build" becomes "help build", "our models" "your models". */
const toThem = (s: string) => s.replace(/\bhelp us\b/gi, 'help').replace(/\b(?:our|the company['’]s)\b/gi, 'your').replace(/\bwith us\b|\bfor us\b/gi, '').replace(/\s{2,}/g, ' ').trim();

const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const mentions = (text: string, skill: string) => new RegExp(`(?:^|[^a-z0-9+#])${escaped(skill.toLowerCase())}(?:$|[^a-z0-9+#])`).test(text);

/** `about` is what the user can offer: their skills and resume lines. The need closest to it is chosen. */
export function needFrom(job: { title: string; description?: string; company?: string }, about: { skills?: string[]; facts?: Pick<ResumeFact, 'claim'>[] }): JobNeed {
  const text = job.description || '';
  const flat = text.toLowerCase();
  const skills = [...new Set((about.skills || []).map((s) => s.trim()).filter((s) => s.length > 1 || /^[cr]$/i.test(s)))]
    .filter((s) => mentions(flat, s))
    .sort((a, b) => flat.split(b.toLowerCase()).length - flat.split(a.toLowerCase()).length);
  const mine = topicWords([...(about.skills || []), ...(about.facts || []).map((f) => f.claim)].join(' '));
  const field = topicWords(job.title);
  const lines = text.split(/\n|•|(?<=[.;!])\s+(?=[A-Z])/).map(tidy).filter((l) => l.length > 18 && l.length < 320);
  const best = lines
    .map((line, i) => {
      const duty = DUTY.test(line) && !/^\w+(?: \w+)? [–—-] /.test(line);
      if ((!duty && !WANTS.test(line)) || NOT_WORK.test(line.slice(0, 120))) return undefined;
      const short = shorten(line);
      if (!short || /[?!:]|https?:/.test(short)) return undefined;
      const w = [...topicWords(short)];
      const shared = w.filter((x) => mine.has(x)).length;
      const onTopic = w.filter((x) => field.has(x)).length;
      if (!w.length) return undefined;
      return { short, duty, score: shared * 3 + onTopic * 2 + (duty ? (shared + onTopic ? 6 : 2) : 0) - i / 200, shared, onTopic };
    })
    .filter((x) => x !== undefined)
    .sort((a, b) => b.score - a.score)[0];
  const asksFor = best && (best.shared || best.onTopic || best.duty) ? toThem((best.duty ? `someone to ${lower(best.short).replace(/^(?:assist) (?:with|in)\b/i, 'help with')}` : lower(best.short)).replace(job.company ? new RegExp(`\\b(?:the )?${escaped(job.company)}['’]s?(?=\\s)`, 'gi') : /$^/, 'your')) : undefined;
  return { asksFor, skills };
}

// Kinds of work: a resume line about training models belongs with an ML job even when they share no word.
const FIELDS = [
  /\b(?:ai|ml|machine learning|deep learning|neural|llms?|rag|retrieval|nlp|computer vision|image|classifier|chatbot|embeddings?|fine-?tun\w+|pytorch|tensorflow|keras|scikit\S*|hugging ?face|langchain|gen(?:erative)? ?ai|prompts?|agents?|model)\b/i,
  /\b(?:front-?end|full-?stack|web|react|next\.?js|angular|vue|javascript|typescript|css|html|ui|browser)\b/i,
  /\b(?:back-?end|full-?stack|api|apis|node(?:\.?js)?|django|fastapi|spring|golang|microservices?|databases?|postgres\w*|kafka|redis|server)\b/i,
  /\b(?:data scien\w+|data analy\w+|analytics|analyst|sql|pandas|dashboards?|power ?bi|tableau|statistic\w*|etl|forecast\w*)\b/i,
  /\b(?:android|ios|flutter|kotlin|swift|react native|mobile)\b/i,
  /\b(?:devops|cloud|aws|gcp|azure|docker|kubernetes|terraform|ci\/cd|sre)\b/i,
  /\b(?:ux|figma|wireframes?|prototyp\w+|graphic|visual design|designer)\b/i,
  /\b(?:marketing|seo|content|social media|campaigns?|growth|copywrit\w+|brand)\b/i,
  /\b(?:hardware|embedded|firmware|vlsi|fpga|iot|robot\w*|pcb)\b/i,
];
const fieldsOf = (s: string) => FIELDS.flatMap((re, i) => (re.test(s) ? [i] : []));

/** The user's resume lines that have something to do with this job, closest first. Unrelated ones are left out, however impressive. */
export function relatedFacts(facts: ResumeFact[], job: { title: string; description?: string }, need: JobNeed, room = 200): string[] {
  const asked = `${job.title} ${need.asksFor || ''}`;
  const [close, wide, fields] = [topicWords(asked), topicWords(job.description || ''), new Set(fieldsOf(asked))];
  return facts
    .filter((f) => f.verified !== false && f.category !== 'EDUCATION')
    .map((f) => {
      const w = [...topicWords(f.claim)];
      const skill = need.skills.filter((s) => mentions(f.claim.toLowerCase(), s)).length;
      const shared = w.filter((x) => close.has(x)).length;
      const also = w.filter((x) => wide.has(x)).length;
      const field = fieldsOf(f.claim).some((i) => fields.has(i)) ? 1 : 0;
      // A skill the posting names in passing isn't a link to work of another kind.
      const linked = fields.size ? field || shared > 1 : shared || skill || also > 2;
      return { s: factSentence(f), score: linked ? field * 3 + shared * 2 + skill * 2 + also * 0.5 + (/\d/.test(f.claim) ? 0.4 : 0) : 0 };
    })
    .filter((x): x is { s: string; score: number } => !!x.s && x.s.length <= room && x.score > 0)
    .sort((a, b) => b.score - a.score || a.s.length - b.s.length)
    .map((x) => x.s);
}
