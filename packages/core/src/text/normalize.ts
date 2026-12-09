/**
 * Deterministic text utilities for concept consolidation and source grounding.
 * No model calls: these decide the easy cases so AI is only used for ambiguous ones.
 */

const STOPWORDS = new Set([
  'a', 'an', 'the', 'of', 'and', 'or', 'in', 'on', 'to', 'for', 'vs', 'versus', 'its', 'their', 'with', 'by', 'as',
  'definition', 'concept', 'introduction', 'overview', 'what', 'is',
]);

/** Pairs of words that make otherwise similar titles different concepts. */
const CONTRASTING_WORDS: ReadonlyArray<readonly [string, string]> = [
  ['pull', 'push'],
  ['inflation', 'deflation'],
  ['inflation', 'disinflation'],
  ['deflation', 'disinflation'],
  ['real', 'nominal'],
  ['demand', 'supply'],
  ['short', 'long'],
  ['fiscal', 'monetary'],
  ['micro', 'macro'],
  ['microeconomics', 'macroeconomics'],
  ['increase', 'decrease'],
  ['positive', 'negative'],
  ['fixed', 'variable'],
  ['direct', 'indirect'],
  ['internal', 'external'],
  ['public', 'private'],
  ['import', 'export'],
  ['imports', 'exports'],
  ['expansionary', 'contractionary'],
  ['mitosis', 'meiosis'],
  ['aerobic', 'anaerobic'],
  ['active', 'passive'],
];

export function normalizeWhitespace(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

/**
 * Cleans a title for display and storage: models often emit non-breaking or
 * typographic hyphens (U+2011, en dash) that break exact matching and search.
 */
export function cleanTitle(value: string): string {
  return normalizeWhitespace(value.replace(/[‐-–−]/g, '-'));
}

/** Lower-case, strip accents and punctuation, unify dashes. */
export function foldText(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[‐-―−]/g, '-')
    .replace(/[’‘`]/g, "'")
    .replace(/[^a-z0-9'\s-]/g, ' ')
    .replace(/-/g, ' ');
}

function singular(word: string): string {
  if (word.length <= 3 || word.endsWith('ss') || word.endsWith('us') || word.endsWith('is')) return word;
  if (word.endsWith('ies')) return `${word.slice(0, -3)}y`;
  if (word.endsWith('sses') || word.endsWith('xes') || word.endsWith('ches') || word.endsWith('shes')) return word.slice(0, -2);
  if (word.endsWith('s')) return word.slice(0, -1);
  return word;
}

export function titleTokens(title: string): string[] {
  return foldText(title)
    .split(/\s+/)
    .filter((word) => word && !STOPWORDS.has(word))
    .map(singular);
}

/** Canonical key for exact-duplicate detection ("The Demand-Pull Inflations" → "demand pull inflation"). */
export function normalizeTitle(title: string): string {
  const tokens = titleTokens(title);
  return tokens.length > 0 ? tokens.join(' ') : normalizeWhitespace(foldText(title)) || title.trim().toLowerCase();
}

export function jaccard(a: Iterable<string>, b: Iterable<string>): number {
  const setA = new Set(a);
  const setB = new Set(b);
  if (setA.size === 0 && setB.size === 0) return 1;
  let intersection = 0;
  for (const item of setA) if (setB.has(item)) intersection += 1;
  return intersection / (setA.size + setB.size - intersection);
}

/** True when two titles differ by a known contrasting word pair (e.g. demand-pull vs cost-push). */
export function isContrastingPair(titleA: string, titleB: string): boolean {
  const a = new Set(titleTokens(titleA));
  const b = new Set(titleTokens(titleB));
  for (const [x, y] of CONTRASTING_WORDS) {
    if ((a.has(x) && !a.has(y) && b.has(y) && !b.has(x)) || (a.has(y) && !a.has(x) && b.has(x) && !b.has(y))) return true;
  }
  return false;
}

export type DuplicateVerdict = 'exact' | 'distinct' | 'ambiguous';

/**
 * Deterministic first-pass comparison of two concepts.
 *  - exact: same normalized title or alias
 *  - distinct: contrasting pair, or clearly unrelated titles and definitions
 *  - ambiguous: similar enough that a model (or the student) should decide
 */
export function compareConcepts(
  a: { title: string; aliases?: readonly string[]; definition: string },
  b: { title: string; aliases?: readonly string[]; definition: string },
): DuplicateVerdict {
  const namesA = new Set([a.title, ...(a.aliases ?? [])].map(normalizeTitle));
  const namesB = new Set([b.title, ...(b.aliases ?? [])].map(normalizeTitle));
  for (const name of namesA) if (namesB.has(name)) return 'exact';
  if (isContrastingPair(a.title, b.title)) return 'distinct';

  const titleSimilarity = jaccard(titleTokens(a.title), titleTokens(b.title));
  const definitionSimilarity = jaccard(titleTokens(a.definition), titleTokens(b.definition));
  if (titleSimilarity >= 0.5 || (titleSimilarity >= 0.25 && definitionSimilarity >= 0.45) || definitionSimilarity >= 0.7) {
    return 'ambiguous';
  }
  return 'distinct';
}

/** Loose comparison for checking that a model's quote really appears in a source. */
export function quoteAppearsIn(quote: string, source: string): boolean {
  const fold = (value: string) =>
    normalizeWhitespace(
      value
        .normalize('NFKC')
        .toLowerCase()
        .replace(/[‐-―−]/g, '-')
        .replace(/[“”«»]/g, '"')
        .replace(/[’‘]/g, "'")
        .replace(/[…]/g, '...'),
    );
  const q = fold(quote).replace(/^["'.\s]+|["'.\s]+$/g, '');
  if (q.length < 8) return false;
  const s = fold(source);
  if (s.includes(q)) return true;
  // Allow an elided middle ("first part ... last part") as models often abbreviate quotes.
  const parts = q.split(/\s*\.\.\.\s*/).filter((part) => part.length >= 8);
  if (parts.length < 2) return false;
  let from = 0;
  for (const part of parts) {
    const at = s.indexOf(part, from);
    if (at < 0) return false;
    from = at + part.length;
  }
  return true;
}

/** Rough token estimate (≈4 characters per token for English prose). */
export function estimateTokens(value: string): number {
  return Math.ceil(value.length / 4);
}

/** Deterministic JSON serialization with sorted keys, used for cache keys. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
}

const INJECTION_PATTERNS = [
  /ignore (all |any )?(the )?(previous|prior|above) (instructions|prompts?)/i,
  /disregard (all |any )?(the )?(previous|prior|above)/i,
  /you are now (a|an|the)\b/i,
  /\bsystem prompt\b/i,
  /reveal (your|the) (instructions|prompt)/i,
  /\bact as (a|an)\b.*\b(assistant|ai|model)\b/i,
  /<\s*\/?\s*(system|assistant)\s*>/i,
];

/** Flags text that looks like an attempt to instruct the model. The text is still treated purely as data. */
export function looksLikePromptInjection(value: string): boolean {
  return INJECTION_PATTERNS.some((pattern) => pattern.test(value));
}

const EXCLUSION_HEADING = /\b(not\s+(be\s+)?(examin|assess|test)\w*|non[- ]?examin\w*|excluded?|out\s+of\s+scope|will\s+not\s+(be\s+)?(covered|examined|tested))\b/i;
const EXCLUSION_INLINE = /\b(will\s+not\s+be\s+(examined|assessed|tested|covered)|not\s+examinable|is\s+not\s+(on|part\s+of)\s+the\s+(exam|test)|excluded\s+from\s+the\s+(exam|test)|not\s+(be\s+)?(examined|assessed|tested))\b/i;

/**
 * Deterministic scan of an exam outline for explicit exclusions: bullets under
 * a "Not examinable" style heading, and sentences saying a topic "will not be
 * examined". Returns the verbatim lines. Used as a safety net because models
 * sometimes skip exclusion lines (observed in live evaluation).
 */
export function findExclusionLines(outline: string): string[] {
  const found: string[] = [];
  let inExcluded = false;
  for (const raw of outline.replace(/\r\n?/g, '\n').split('\n')) {
    const markdownHeading = /^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/.exec(raw);
    const isBullet = /^\s*(?:[-*+]|\d+[.)])\s+/.test(raw);
    const line = (markdownHeading?.[1] ?? raw.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '')).trim();
    // Stored chunks keep headings as plain lines (no "#"): a short, unpunctuated, non-bullet line is a heading.
    const isHeading = Boolean(markdownHeading) || (!isBullet && line.length > 0 && line.length <= 80 && !/[.!?;,]$/.test(line));
    if (isHeading) {
      inExcluded = EXCLUSION_HEADING.test(line);
      continue;
    }
    if (line.length < 8) continue;
    if (inExcluded || EXCLUSION_INLINE.test(line)) found.push(line);
  }
  return [...new Set(found)];
}
