import {
  AI_OPERATION_CONTRACTS,
  STRUCTURAL_THEMES,
  quoteAppearsIn,
  type AiOperation,
  type OperationInput,
  type OperationOutput,
} from '@study-coach/core';
import { SYNTHETIC_DIAGNOSTIC_CONTEXT, SYNTHETIC_TUTOR_TURN } from '@study-coach/fixtures/economics';
import {
  CONSOLIDATE_CONCEPTS,
  DIAGNOSTIC_PING,
  DOCUMENT_CLASSIFY,
  EXTRACT_CONCEPTS,
  INFER_RELATIONSHIPS,
  MAP_EXAM_SCOPE,
  PERSONALIZATION_CONTEXT,
  PROFILE_NORMALIZE,
  dataBlock,
} from '@study-coach/prompts';
import {
  mockConsolidate,
  mockDocumentClassify,
  mockExamScope,
  mockExtractConcepts,
  mockPersonalization,
  mockProfileNormalize,
  mockRelationships,
} from './mock-generators';
import { promptVersionOf, systemMessage, userMessage, type OperationDefinition } from './types';

export { estimateRequestTokens, promptVersionOf, toProviderJsonSchema, type OperationDefinition } from './types';

type Def<Op extends AiOperation> = OperationDefinition<OperationInput<Op>, OperationOutput<Op>>;

const contract = <Op extends AiOperation>(op: Op) => ({
  inputSchema: AI_OPERATION_CONTRACTS[op].input as unknown as Def<Op>['inputSchema'],
  outputSchema: AI_OPERATION_CONTRACTS[op].output as unknown as Def<Op>['outputSchema'],
});

const THEMES_LINE = `Allowed structural themes: ${STRUCTURAL_THEMES.join(', ')}.`;

export const diagnosticPing: Def<'diagnostic.ping'> = {
  operation: 'diagnostic.ping',
  ...contract('diagnostic.ping'),
  schemaName: 'diagnostic_tutor_turn',
  modelTier: 'fast',
  requiredCapabilities: ['text', 'structuredJson'],
  maxInputChars: 200,
  maxOutputTokens: 1_500,
  timeoutMs: 30_000,
  maxRepairAttempts: 1,
  prompts: [DIAGNOSTIC_PING],
  buildMessages() {
    // The browser's input is a fixed probe. Only synthetic context is ever sent to the provider.
    const ctx = SYNTHETIC_DIAGNOSTIC_CONTEXT;
    return [
      systemMessage([DIAGNOSTIC_PING]),
      userMessage(
        [dataBlock('SOURCE', `chunk id: ${ctx.chunkId}\nheading: ${ctx.heading}\n\n${ctx.text}`), dataBlock('INTEREST', ctx.interest)].join('\n\n'),
      ),
    ];
  },
  refine(output) {
    if (output.tutorTurn.sourceChunkId !== SYNTHETIC_DIAGNOSTIC_CONTEXT.chunkId) return { error: 'The response cited a source that was not provided.' };
    if (!output.isSyntheticContent) return { error: 'The response did not mark itself as synthetic content.' };
    return { output, warnings: [] };
  },
  mock: () => SYNTHETIC_TUTOR_TURN,
};

export const profileNormalize: Def<'profile.normalize'> = {
  operation: 'profile.normalize',
  ...contract('profile.normalize'),
  schemaName: 'learning_profile',
  modelTier: 'text',
  requiredCapabilities: ['text', 'structuredJson'],
  maxInputChars: 14_000,
  maxOutputTokens: 2_200,
  timeoutMs: 45_000,
  maxRepairAttempts: 1,
  prompts: [PROFILE_NORMALIZE],
  buildMessages(input) {
    const body =
      input.source === 'imported_markdown'
        ? dataBlock('PROFILE', input.markdown ?? '')
        : (input.answers ?? []).map((a, i) => dataBlock(`ANSWER ${i + 1}`, `Question: ${a.question}\nAnswer: ${a.answer}`)).join('\n\n');
    return [systemMessage([PROFILE_NORMALIZE]), userMessage(`${THEMES_LINE}\nSource: ${input.source}\n\n${body}`)];
  },
  refine(output) {
    // Drop duplicate interest names (case-insensitive) so the student does not see them twice.
    const seen = new Set<string>();
    const interests = output.interests.filter((interest) => {
      const key = interest.name.toLowerCase().trim();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    const warnings = interests.length < output.interests.length ? ['Removed duplicate interests.'] : [];
    return { output: { ...output, interests }, warnings };
  },
  mock: mockProfileNormalize,
};

export const documentClassify: Def<'document.classify'> = {
  operation: 'document.classify',
  ...contract('document.classify'),
  schemaName: 'document_classification',
  modelTier: 'fast',
  requiredCapabilities: ['text', 'structuredJson'],
  maxInputChars: 10_000,
  maxOutputTokens: 400,
  timeoutMs: 20_000,
  maxRepairAttempts: 1,
  prompts: [DOCUMENT_CLASSIFY],
  buildMessages(input) {
    return [
      systemMessage([DOCUMENT_CLASSIFY]),
      userMessage(
        [
          dataBlock('FILENAME', input.fileName),
          `Format: ${input.format}`,
          dataBlock('HEADINGS', input.headings.join('\n')),
          dataBlock('EXCERPT', input.excerpt),
        ].join('\n\n'),
      ),
    ];
  },
  mock: mockDocumentClassify,
};

export const extractConcepts: Def<'course.extract_concepts'> = {
  operation: 'course.extract_concepts',
  ...contract('course.extract_concepts'),
  schemaName: 'concept_extraction',
  modelTier: 'text',
  requiredCapabilities: ['text', 'structuredJson'],
  maxInputChars: 11_000,
  maxOutputTokens: 2_300,
  timeoutMs: 60_000,
  maxRepairAttempts: 1,
  prompts: [EXTRACT_CONCEPTS],
  buildMessages(input) {
    const sources = input.sources
      .map((s) => dataBlock(`SOURCE ${s.key}`, `location: ${s.location}\nheadings: ${s.headingPath}\n\n${s.text}`))
      .join('\n\n');
    const existing = input.existingConceptTitles.length > 0 ? input.existingConceptTitles.map((t) => `- ${t}`).join('\n') : '(none)';
    return [
      systemMessage([EXTRACT_CONCEPTS]),
      userMessage(`${THEMES_LINE}\n${dataBlock('COURSE', input.courseTitle)}\nDocument type: ${input.documentKind}\n${dataBlock('EXISTING TITLES', existing)}\n\n${sources}`),
    ];
  },
  refine(output, input) {
    const sources = new Map(input.sources.map((s) => [s.key, s.text]));
    const warnings: string[] = [];
    const concepts = output.concepts.filter((concept) => {
      const unknown = concept.sourceKeys.filter((key) => !sources.has(key));
      if (unknown.length > 0) {
        warnings.push(`Rejected concept "${concept.title}": it cited source(s) that were not provided (${unknown.join(', ')}).`);
        return false;
      }
      const grounded = concept.sourceKeys.some((key) => quoteAppearsIn(concept.evidenceQuote, sources.get(key)!));
      if (!grounded) {
        warnings.push(`Rejected concept "${concept.title}": its evidence quote does not appear in the cited source.`);
        return false;
      }
      return true;
    });
    const chunkAssessments = output.chunkAssessments.filter((a) => sources.has(a.sourceKey));
    if (chunkAssessments.length < output.chunkAssessments.length) warnings.push('Ignored assessments for unknown sources.');
    return { output: { chunkAssessments, concepts }, warnings };
  },
  mock: mockExtractConcepts,
};

export const consolidateConcepts: Def<'course.consolidate_concepts'> = {
  operation: 'course.consolidate_concepts',
  ...contract('course.consolidate_concepts'),
  schemaName: 'concept_consolidation',
  modelTier: 'text',
  requiredCapabilities: ['text', 'structuredJson'],
  maxInputChars: 16_000,
  maxOutputTokens: 1_500,
  timeoutMs: 45_000,
  maxRepairAttempts: 1,
  prompts: [CONSOLIDATE_CONCEPTS],
  buildMessages(input) {
    const pairs = input.pairs
      .map((p) =>
        dataBlock(
          `PAIR ${p.pairKey}`,
          `A: ${p.a.title} (topic: ${p.a.topic})\n${p.a.definition}\n\nB: ${p.b.title} (topic: ${p.b.topic})\n${p.b.definition}`,
        ),
      )
      .join('\n\n');
    return [systemMessage([CONSOLIDATE_CONCEPTS]), userMessage(pairs)];
  },
  refine(output, input) {
    const keys = new Set(input.pairs.map((p) => p.pairKey));
    const warnings: string[] = [];
    const decided = new Map<string, (typeof output.decisions)[number]>();
    for (const decision of output.decisions) {
      if (!keys.has(decision.pairKey)) warnings.push(`Ignored decision for unknown pair ${decision.pairKey}.`);
      else if (!decided.has(decision.pairKey)) decided.set(decision.pairKey, decision);
    }
    // Pairs the model skipped become "uncertain" so the student reviews them instead of a silent merge.
    for (const key of keys) {
      if (!decided.has(key)) decided.set(key, { pairKey: key, decision: 'uncertain', reason: 'No decision was returned for this pair.', preferredTitle: '' });
    }
    return { output: { decisions: [...decided.values()] }, warnings };
  },
  mock: mockConsolidate,
};

export const inferRelationships: Def<'course.infer_relationships'> = {
  operation: 'course.infer_relationships',
  ...contract('course.infer_relationships'),
  schemaName: 'concept_relationships',
  modelTier: 'text',
  requiredCapabilities: ['text', 'structuredJson'],
  maxInputChars: 14_000,
  maxOutputTokens: 2_400,
  timeoutMs: 60_000,
  maxRepairAttempts: 1,
  prompts: [INFER_RELATIONSHIPS],
  buildMessages(input) {
    const concepts = input.concepts.map((c) => `${c.key}: ${c.title} [${c.topic}] — ${c.definition}`).join('\n');
    return [systemMessage([INFER_RELATIONSHIPS]), userMessage(`${dataBlock('COURSE', input.courseTitle)}\n\n${dataBlock('CONCEPTS', concepts)}`)];
  },
  refine(output, input) {
    const keys = new Set(input.concepts.map((c) => c.key));
    const warnings: string[] = [];
    const seen = new Set<string>();
    const relationships = output.relationships.filter((r) => {
      if (!keys.has(r.from) || !keys.has(r.to)) {
        warnings.push(`Ignored a relationship that referenced an unknown concept (${r.from} → ${r.to}).`);
        return false;
      }
      if (r.from === r.to) {
        warnings.push(`Ignored a self-relationship on ${r.from}.`);
        return false;
      }
      const id = `${r.from}|${r.to}|${r.type}`;
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    });
    return { output: { relationships }, warnings };
  },
  mock: mockRelationships,
};

export const mapExamScope: Def<'course.map_exam_scope'> = {
  operation: 'course.map_exam_scope',
  ...contract('course.map_exam_scope'),
  schemaName: 'exam_scope',
  modelTier: 'text',
  requiredCapabilities: ['text', 'structuredJson'],
  maxInputChars: 14_000,
  maxOutputTokens: 2_500,
  timeoutMs: 60_000,
  maxRepairAttempts: 1,
  prompts: [MAP_EXAM_SCOPE],
  buildMessages(input) {
    const outline = input.outline.map((b) => dataBlock(`OUTLINE ${b.key}`, `location: ${b.location}\n\n${b.text}`)).join('\n\n');
    const concepts = input.concepts.map((c) => `${c.key}: ${c.title} [${c.topic}]`).join('\n');
    return [systemMessage([MAP_EXAM_SCOPE]), userMessage(`${outline}\n\n${dataBlock('CONCEPTS', concepts || '(none yet)')}`)];
  },
  refine(output, input) {
    const outline = new Map(input.outline.map((b) => [b.key, b.text]));
    const conceptKeys = new Set(input.concepts.map((c) => c.key));
    const warnings: string[] = [];
    const objectives = output.objectives
      .filter((o) => {
        const source = outline.get(o.sourceKey);
        if (!source) {
          warnings.push(`Rejected objective "${o.statement}": unknown outline block.`);
          return false;
        }
        if (!quoteAppearsIn(o.evidenceQuote, source)) {
          warnings.push(`Rejected objective "${o.statement}": its quote does not appear in the outline.`);
          return false;
        }
        return true;
      })
      .map((o) => ({ ...o, conceptKeys: o.conceptKeys.filter((k) => conceptKeys.has(k)) }));
    return { output: { objectives, unmappedOutlineTopics: output.unmappedOutlineTopics }, warnings };
  },
  mock: mockExamScope,
};

export const generatePersonalization: Def<'personalization.generate_context'> = {
  operation: 'personalization.generate_context',
  ...contract('personalization.generate_context'),
  schemaName: 'teaching_context',
  modelTier: 'text',
  requiredCapabilities: ['text', 'structuredJson'],
  maxInputChars: 12_000,
  maxOutputTokens: 2_000,
  timeoutMs: 45_000,
  maxRepairAttempts: 1,
  prompts: [PERSONALIZATION_CONTEXT],
  buildMessages(input) {
    const concept = `${input.concept.title}\nDefinition: ${input.concept.definition}\nObjectives:\n${input.concept.learningObjectives.map((o) => `- ${o}`).join('\n')}\nKey terms: ${input.concept.keyTerms.join(', ')}`;
    const sources = input.sources.map((s) => dataBlock(`SOURCE ${s.key}`, s.text)).join('\n\n');
    const interests = input.interests
      .map((i) =>
        dataBlock(
          `INTEREST ${i.key}`,
          `${i.name} (familiarity: ${i.familiarity})\n${i.description}\nVocabulary: ${i.vocabulary.join(', ')}\nExamples: ${i.examples.join('; ')}`,
        ),
      )
      .join('\n\n');
    return [
      systemMessage([PERSONALIZATION_CONTEXT]),
      userMessage(`${dataBlock('CONCEPT', concept)}\n\n${sources}\n\n${interests}\n\n${dataBlock('STUDENT SUMMARY', input.profileSummary || '(none)')}`),
    ];
  },
  refine(output, input) {
    const interestKeys = new Set(input.interests.map((i) => i.key));
    const sourceKeys = new Set(input.sources.map((s) => s.key));
    const warnings: string[] = [];
    const contexts = output.contexts
      .map((c) => ({ ...c, interestKeys: c.interestKeys.filter((k) => interestKeys.has(k)) }))
      .filter((c) => {
        if (c.interestKeys.length === 0) warnings.push('Rejected a teaching context that referenced no provided interest.');
        return c.interestKeys.length > 0;
      });
    const cited = output.sourceKeys.filter((k) => sourceKeys.has(k));
    if (cited.length < output.sourceKeys.length) warnings.push('Ignored citations of sources that were not provided.');
    let recommendation = output.recommendation;
    if (recommendation === 'personalize' && contexts.length === 0) {
      recommendation = 'conventional';
      warnings.push('No valid personalized context was returned, so a conventional explanation is recommended.');
    }
    return { output: { ...output, recommendation, contexts, sourceKeys: cited }, warnings };
  },
  mock: mockPersonalization,
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- heterogeneous registry; each entry is fully typed above.
export const OPERATIONS: Record<AiOperation, OperationDefinition<any, any>> = {
  'diagnostic.ping': diagnosticPing,
  'profile.normalize': profileNormalize,
  'document.classify': documentClassify,
  'course.extract_concepts': extractConcepts,
  'course.consolidate_concepts': consolidateConcepts,
  'course.infer_relationships': inferRelationships,
  'course.map_exam_scope': mapExamScope,
  'personalization.generate_context': generatePersonalization,
};

export function isAllowedOperation(operation: string): operation is AiOperation {
  return Object.hasOwn(OPERATIONS, operation);
}

export const operationPromptVersion = (operation: AiOperation): string => promptVersionOf(OPERATIONS[operation].prompts);
