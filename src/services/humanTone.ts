// Does this read like a person wrote it? Plain rules, no model: the habits that make a hiring
// manager stop reading. `toneIssues` says what to change (sent back to the writer, once);
// `plainWords` fixes the small ones on the spot. Neither ever adds a claim.
import { lintOutreachText } from './phraseLinter';

const SWAPS: [RegExp, string][] = [
  [/\butili[sz]e([sd])?\b/gi, 'use$1'],
  [/\butili[sz]ing\b/gi, 'using'],
  [/\bleverag(?:e|ing)\b(?= \w)/gi, 'using'],
  [/\bin order to\b/gi, 'to'],
  [/\bdue to the fact that\b/gi, 'because'],
  [/\ba wide (?:range|variety|array) of\b/gi, 'many'],
  [/\b(?:Additionally|Furthermore|Moreover|In addition),\s*(\w)/g, '$1'],
  [/\bcutting[- ]edge\b/gi, 'new'],
  [/\brobust\b/gi, 'reliable'],
  [/\bseamless(ly)?\b/gi, 'smooth$1'],
  [/\s*[—–]\s*(?=[a-z])/g, ', '],
  [/\s+—\s+/g, '. '],
];

/** Small, safe repairs: plainer words, no dash-joined asides, no exclamation marks. */
export function plainWords(text: string): string {
  let out = text;
  for (const [re, to] of SWAPS) out = out.replace(re, to);
  return out
    .replace(/!+/g, '.')
    .replace(/,\s*,/g, ',')
    .replace(/(^|[.?]\s+|\n\s*)([a-z])/g, (m, lead, c, at, all) => (/\b(?:e\.g|i\.e|etc|vs)\.\s*$/i.test(all.slice(0, at + 1)) ? m : lead + c.toUpperCase()))
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

const TELLS: [RegExp, string][] = [
  [/\bnot (?:only|just|merely)\b[^.]*\bbut\b/i, 'drop the “not only… but also” construction'],
  [/\b(?:thrilled|excited|eager|passionate|keen|honou?red|enthusiastic) (?:to|about|by)\b/i, 'show interest with a specific detail instead of naming the feeling'],
  [/\b(?:at the intersection of|ever-(?:evolving|changing)|fast-paced|landscape|realm|pivotal|foster(?:ing)?|underscore|showcase|myriad|plethora|meticulous\w*|vibrant|transformative|holistic)\b/i, 'use an everyday word for “$&”'],
  [/\b(?:unique opportunity|valuable experience|strong foundation|proven track record|hit the ground running|perfect fit|great fit|ideal candidate|make a (?:meaningful |real |lasting )?(?:impact|difference))\b/i, 'cut the stock phrase “$&”'],
  [/^(?:As an? [^,.]{3,60},|With (?:a|my) (?:strong |solid )?(?:background|foundation|experience|passion)\b)/i, 'don’t open with “As a …” or “With a background in …”'],
  [/\b(?:in conclusion|overall|ultimately|in summary),/i, 'end on the last real point, with no summing-up line'],
  [/\b(?:I am confident|I believe) (?:that )?(?:my|I)\b/i, 'state the evidence, not the confidence'],
];

const sentencesOf = (t: string) => t.match(/(?:[^.!?\n]|[.!?](?=[0-9A-Za-z]))+[.!?]*/g)?.map((s) => s.trim()).filter(Boolean) || [];

/** What gives a written answer away, as instructions for a rewrite. Empty when it reads fine. */
export function toneIssues(text: string): string[] {
  const issues: string[] = [];
  const plain = text.replace(/\s*\[FACT-\d+\]/g, '');
  for (const [re, advice] of TELLS) {
    const m = plain.match(re);
    if (m) issues.push(advice.replace('$&', m[0]));
  }
  for (const i of lintOutreachText(plain).issues.slice(0, 3)) issues.push(`cut “${i.phrase}”`);
  const sentences = sentencesOf(plain);
  if (sentences.length >= 4) {
    if (sentences.filter((s) => /^I\b/.test(s)).length / sentences.length > 0.7) issues.push('start fewer sentences with “I”');
    const lengths = sentences.map((s) => s.split(/\s+/).length);
    const mean = lengths.reduce((a, b) => a + b, 0) / lengths.length;
    const spread = Math.sqrt(lengths.reduce((a, b) => a + (b - mean) ** 2, 0) / lengths.length);
    if (mean > 8 && spread / mean < 0.18) issues.push('vary the sentence length; include one short sentence');
  }
  if (sentences.some((s) => s.split(/\s+/).length > 38)) issues.push('split the longest sentence');
  return Array.from(new Set(issues));
}
