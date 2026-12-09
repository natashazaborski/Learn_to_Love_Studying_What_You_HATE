/**
 * Deterministic synthetic outputs for the mock provider. They derive simple,
 * clearly labelled results from the request input (headings, definitional
 * sentences, keywords) so the whole pipeline can be exercised without any
 * model. They are NOT a measure of real model quality.
 */
import {
  compareConcepts,
  foldText,
  isContrastingPair,
  normalizeTitle,
  suggestDocumentKind,
  titleTokens,
  type OperationInput,
  type OperationOutput,
  type StructuralTheme,
} from '@study-coach/core';

const THEME_KEYWORDS: ReadonlyArray<readonly [RegExp, StructuralTheme]> = [
  [/\b(demand|supply|market|price|customers?|subscriptions?)\b/, 'supply_and_demand'],
  [/\b(scarc|limited|capacity|shortage|gpus?|compute|competition|compet)/, 'scarcity_and_competition'],
  [/\b(growth|grow|scal|productivity|compound)/, 'growth_and_compounding'],
  [/\b(caus|leads? to|results? in|because|effect)/, 'cause_and_effect_chains'],
  [/\b(policy|central bank|incentive|decision|pricing|entrepreneur|business|invest)/, 'incentives_and_decisions'],
  [/\b(system|network|software|infrastructure|platform)/, 'systems_and_networks'],
  [/\b(process|step|sequence|routine|workflow|automation)/, 'processes_and_sequences'],
  [/\b(train|practice|gymnast|coach|adapt|skill)/, 'training_and_adaptation'],
  [/\b(rate|measure|index|level|compar|percent)/, 'measurement_and_comparison'],
  [/\b(balance|equilibrium|stable|stability)/, 'balance_and_equilibrium'],
  [/\b(risk|uncertain|expectation)/, 'risk_and_uncertainty'],
  [/\b(music|melody|rhythm|recipe|cook|structure|anatomy)/, 'structure_and_function'],
];

export function themesFor(value: string, max = 4): StructuralTheme[] {
  const text = value.toLowerCase();
  const themes: StructuralTheme[] = [];
  for (const [pattern, theme] of THEME_KEYWORDS) if (pattern.test(text) && !themes.includes(theme)) themes.push(theme);
  return themes.slice(0, max);
}

const clip = (value: string, max: number) => (value.length > max ? `${value.slice(0, max - 1).trimEnd()}…` : value);

// ------------------------------------------------------------- profile

type ProfileOut = OperationOutput<'profile.normalize'>;
type Section = 'interests' | 'goals' | 'projects' | 'knowledge' | 'preferences' | 'struggles' | 'uncertainties' | 'other';

function sectionFor(heading: string): Section {
  const h = heading.toLowerCase();
  if (/uncertain|confirm|verify/.test(h)) return 'uncertainties';
  if (/difficult|struggl|bor|frustrat|uninterest|dislike/.test(h)) return 'struggles';
  if (/goal|ambition|aspir|accomplish|future/.test(h)) return 'goals';
  if (/project|business|activit|invested|working on/.test(h)) return 'projects';
  if (/understand|knowledge|expertise|already know|know well|deep/.test(h) && !/interest|passion/.test(h)) return 'knowledge';
  if (/learn|prefer|example|analog|explain/.test(h)) return 'preferences';
  if (/interest|passion|curio|fascinat|enjoy|research|hobb|attention|talk about/.test(h)) return 'interests';
  return 'other';
}

function splitNameAndDescription(item: string): { name: string; description: string } {
  const match = /^\**([^:—–]{2,80}?)\**\s*[:—–]\s*(.+)$/.exec(item);
  if (match) return { name: match[1]!.trim(), description: match[2]!.trim() };
  const words = item.split(/\s+/);
  return { name: words.slice(0, 6).join(' ').replace(/[.,;]+$/, ''), description: words.length > 6 ? item : '' };
}

export function mockProfileNormalize(input: OperationInput<'profile.normalize'>): ProfileOut {
  const out: ProfileOut = {
    summary: '',
    interests: [],
    goals: [],
    existingKnowledge: [],
    projects: [],
    explanationPreferences: [],
    strugglesWith: [],
    uncertainties: [],
  };
  const seen = new Set<string>();
  const addInterest = (raw: string, importance: number) => {
    const { name, description } = splitNameAndDescription(raw);
    const key = name.toLowerCase();
    if (!name || seen.has(key) || out.interests.length >= 25) return;
    seen.add(key);
    out.interests.push({
      name: clip(name, 120),
      description: clip(description, 400),
      category: 'other',
      importance,
      familiarity: 'unknown',
      vocabulary: titleTokens(name).slice(0, 6),
      examples: [],
      relatedInterestNames: [],
      structuralThemes: themesFor(`${name} ${description}`),
      provenance: 'student_stated',
    });
  };
  const statement = (text: string) => ({ text: clip(text, 400), provenance: 'student_stated' as const });
  const add = (section: Section, item: string, importance: number) => {
    if (!item.trim()) return;
    if (section === 'interests' || section === 'other') addInterest(item, importance);
    else if (section === 'goals' && out.goals.length < 15) out.goals.push(statement(item));
    else if (section === 'knowledge' && out.existingKnowledge.length < 15) out.existingKnowledge.push(statement(item));
    else if (section === 'preferences' && out.explanationPreferences.length < 15) out.explanationPreferences.push(statement(item));
    else if (section === 'struggles' && out.strugglesWith.length < 15) out.strugglesWith.push(statement(item));
    else if (section === 'uncertainties' && out.uncertainties.length < 15) out.uncertainties.push(clip(item, 400));
    else if (section === 'projects' && out.projects.length < 15) {
      const { name, description } = splitNameAndDescription(item);
      out.projects.push({ name: clip(name, 120), description: clip(description, 400), provenance: 'student_stated' });
    }
  };

  if (input.source === 'imported_markdown') {
    let section: Section = 'other';
    let importance = 4;
    for (const line of (input.markdown ?? '').split(/\r?\n/)) {
      const heading = /^#{1,6}\s+(.+)$/.exec(line);
      if (heading) {
        section = sectionFor(heading[1]!);
        importance = /strong|deep|passion/i.test(heading[1]!) ? 5 : /casual|minor/i.test(heading[1]!) ? 2 : 4;
        continue;
      }
      const bullet = /^\s*(?:[-*+]|\d+[.)])\s+(.+)$/.exec(line);
      if (bullet && section !== 'other') add(section, bullet[1]!.replace(/\*\*/g, '').trim(), importance);
    }
  } else {
    for (const { question, answer } of input.answers ?? []) {
      const q = question.toLowerCase();
      const parts = answer.split(/[,;\n]|\band\b/).map((p) => p.trim()).filter((p) => p.length > 1);
      if (/accomplish/.test(q)) add('goals', answer, 4);
      else if (/projects|invested/.test(q)) parts.forEach((p) => add('projects', p, 4));
      else if (/understand particularly well/.test(q)) parts.forEach((p) => add('knowledge', p, 4));
      else if (/struggle/.test(q)) parts.forEach((p) => add('struggles', p, 4));
      else if (/examples|anything else/.test(q)) add('preferences', answer, 4);
      else parts.forEach((p) => add('interests', p, /hours|research/.test(q) ? 5 : 4));
    }
  }
  const names = out.interests.slice(0, 3).map((i) => i.name);
  out.summary = clip(
    names.length > 0
      ? `Synthetic mock summary (no AI used): interested in ${names.join(', ')}.`
      : 'Synthetic mock summary (no AI used): no interests found in the provided text.',
    800,
  );
  return out;
}

// ------------------------------------------------------------- classify

export function mockDocumentClassify(input: OperationInput<'document.classify'>): OperationOutput<'document.classify'> {
  const suggestion = suggestDocumentKind(input);
  return { kind: suggestion.kind, confidence: suggestion.confidence, reason: `Mock: ${suggestion.reason}` };
}

// -------------------------------------------------------------- extract

const DEFINITION = /^(?:(?:An?|The)\s+(?=[a-z]))?([A-Za-z][A-Za-z\-' ]{1,60}?)\s+(?:is|are|refers to|occurs when|describes|means)\s+(.{10,})$/;
const SKIP_SUBJECTS = /^(this|it|there|these|those|that|they|here|which|what|answer|question)$/i;

function sentences(value: string): string[] {
  return value
    .split(/\n+|(?<=[.!?])\s+(?=[A-Z])/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function mockExtractConcepts(input: OperationInput<'course.extract_concepts'>): OperationOutput<'course.extract_concepts'> {
  const concepts: OperationOutput<'course.extract_concepts'>['concepts'] = [];
  const chunkAssessments: OperationOutput<'course.extract_concepts'>['chunkAssessments'] = [];
  const titles = new Map<string, string>();
  for (const existing of input.existingConceptTitles) titles.set(normalizeTitle(existing), existing);

  for (const source of input.sources) {
    let found = 0;
    for (const sentence of sentences(source.text)) {
      const match = DEFINITION.exec(sentence);
      if (!match) continue;
      const subject = match[1]!.trim();
      // Not a definition: demonstrative subjects ("This reading is…") or negations ("X is not …").
      if (SKIP_SUBJECTS.test(subject.split(/\s+/)[0]!) || subject.split(/\s+/).length > 6 || /^not\b/i.test(match[2]!)) continue;
      const known = titles.get(normalizeTitle(subject));
      const title = known ?? subject.charAt(0).toUpperCase() + subject.slice(1);
      if (concepts.some((c) => normalizeTitle(c.title) === normalizeTitle(title)) || concepts.length >= 15) continue;
      const definitionText = clip(sentence, 800);
      const folded = foldText(sentence);
      const prerequisiteTitles = [...titles.values(), ...concepts.map((c) => c.title)]
        .filter((other) => normalizeTitle(other) !== normalizeTitle(title))
        .filter((other) => folded.includes(foldText(other).trim()))
        .slice(0, 8);
      concepts.push({
        title: clip(title, 120),
        definition: definitionText,
        plainSummary: clip(`In short: ${sentence}`, 600),
        learningObjectives: [`Define ${title.toLowerCase()}.`, `Explain ${title.toLowerCase()} using an example.`],
        keyFacts: [],
        keyTerms: [title.toLowerCase(), ...prerequisiteTitles.map((t) => t.toLowerCase())].slice(0, 12).map((t) => clip(t, 80)),
        formulas: [],
        prerequisiteTitles,
        relatedTitles: [],
        examples: [],
        assessmentFormats: ['DEFINITION', 'SHORT_ANSWER'],
        complexity: sentence.split(/\s+/).length > 25 ? 3 : 2,
        estimatedMinutes: 10,
        requiresDiagram: /\b(diagram|graph|curve|figure|chart)\b/i.test(sentence),
        mechanismTags: themesFor(sentence),
        topic: clip(source.headingPath.split(' > ')[0] || 'General', 80),
        sourceKeys: [source.key],
        evidenceQuote: clip(sentence, 400),
        uncertainties: [],
      });
      titles.set(normalizeTitle(title), title);
      found += 1;
    }
    const text = source.text.trim();
    const contentType =
      found > 0
        ? 'examinable_content'
        : /\b(question|q)\s*\d|\?\s*$/im.test(text)
          ? 'assessment_only'
          : /\[(image|figure|diagram)[^\]]*\]/i.test(text) && text.length < 200
            ? 'needs_visual'
            : text.length < 40
              ? 'empty'
              : 'supplementary';
    chunkAssessments.push({ sourceKey: source.key, contentType, note: found > 0 ? `Mock: ${found} definitional sentence(s)` : 'Mock: no definitional sentences' });
  }
  return { chunkAssessments, concepts };
}

// ---------------------------------------------------------- consolidate

export function mockConsolidate(input: OperationInput<'course.consolidate_concepts'>): OperationOutput<'course.consolidate_concepts'> {
  return {
    decisions: input.pairs.map(({ pairKey, a, b }) => {
      const verdict = compareConcepts({ title: a.title, definition: a.definition }, { title: b.title, definition: b.definition });
      if (verdict === 'exact') return { pairKey, decision: 'same_concept' as const, reason: 'Mock: identical normalized titles', preferredTitle: a.title };
      if (verdict === 'distinct') return { pairKey, decision: 'distinct' as const, reason: 'Mock: titles or definitions differ', preferredTitle: '' };
      return { pairKey, decision: 'uncertain' as const, reason: 'Mock: similar titles; needs your review', preferredTitle: '' };
    }),
  };
}

// -------------------------------------------------------- relationships

export function mockRelationships(input: OperationInput<'course.infer_relationships'>): OperationOutput<'course.infer_relationships'> {
  const relationships: OperationOutput<'course.infer_relationships'>['relationships'] = [];
  for (const a of input.concepts) {
    for (const b of input.concepts) {
      if (a.key === b.key) continue;
      const titleA = foldText(a.title).trim();
      if (titleA.length >= 4 && foldText(b.definition).includes(titleA) && relationships.length < 150) {
        relationships.push({ from: a.key, to: b.key, type: 'prerequisite', rationale: `Mock: the definition of ${b.title} uses ${a.title}`, confidence: 'medium' });
      }
      if (a.key < b.key && isContrastingPair(a.title, b.title) && relationships.length < 150) {
        relationships.push({ from: a.key, to: b.key, type: 'contrasts_with', rationale: 'Mock: contrasting titles', confidence: 'medium' });
      }
    }
  }
  return { relationships };
}

// ------------------------------------------------------------ exam scope

export function mockExamScope(input: OperationInput<'course.map_exam_scope'>): OperationOutput<'course.map_exam_scope'> {
  const objectives: OperationOutput<'course.map_exam_scope'>['objectives'] = [];
  const unmapped: string[] = [];
  for (const block of input.outline) {
    for (const line of block.text.split(/\r?\n/)) {
      const stripped = line.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '').trim();
      const isBullet = stripped !== line.trim();
      if (stripped.length < 8) continue;
      const folded = foldText(stripped);
      const words = new Set(titleTokens(stripped));
      const conceptKeys = input.concepts
        .filter((c) => folded.includes(foldText(c.title).trim()) || titleTokens(c.title).every((t) => words.has(t)))
        .map((c) => c.key)
        .slice(0, 20);
      const excluded = /\bnot (be )?(examin|assessed|tested)|\bexcluded\b|\bwill not be (assessed|tested|examined)\b/i.test(stripped);
      if (conceptKeys.length === 0) {
        if (isBullet && unmapped.length < 20) unmapped.push(clip(stripped, 200));
        continue;
      }
      if (objectives.length >= 40) break;
      objectives.push({
        statement: clip(stripped, 400),
        sourceKey: block.key,
        evidenceQuote: clip(stripped, 400),
        relevance: excluded ? 'explicitly_excluded' : 'explicitly_examinable',
        conceptKeys,
      });
    }
  }
  return { objectives, unmappedOutlineTopics: unmapped };
}

// ------------------------------------------------------- personalization

export function mockPersonalization(input: OperationInput<'personalization.generate_context'>): OperationOutput<'personalization.generate_context'> {
  const interest = input.interests[0]!;
  const familiar = interest.examples[0] ?? interest.vocabulary[0] ?? interest.name;
  const term = input.concept.keyTerms[0] ?? input.concept.title;
  return {
    recommendation: 'personalize',
    recommendationReason: 'Mock: the first approved interest was used without any accuracy judgement.',
    contexts: [
      {
        interestKeys: [interest.key],
        teachingContext: clip(
          `[Synthetic mock — not AI-generated] Picture ${input.concept.title.toLowerCase()} through ${interest.name}: think of "${familiar}" and ask how the same pattern appears in the course definition.`,
          1200,
        ),
        academicMechanism: clip(input.concept.definition || input.concept.title, 400),
        correspondences: [{ familiar: clip(familiar, 200), academic: clip(term, 200) }],
        limitations: ['This synthetic analogy only points at a shared pattern; check it against the course definition.'],
        requiredDistinction: clip(`Use the course definition: ${input.concept.definition}`, 400),
        accuracyCheck: 'Not checked: produced by the mock provider.',
      },
    ],
    conventionalExplanation: clip(input.concept.definition || input.concept.title, 800),
    sourceKeys: [input.sources[0]!.key],
  };
}
