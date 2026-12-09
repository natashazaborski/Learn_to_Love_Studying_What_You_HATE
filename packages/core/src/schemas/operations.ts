/**
 * Input and output contracts for every allow-listed AI operation. Shared by
 * the gateway (which validates requests and model output) and the browser
 * (which validates responses again before using them).
 *
 * Inputs never contain database identifiers: records are referenced by short
 * request-local keys (S1, C1, I1, …) that the client maps back to real ids.
 * This keeps prompts small and makes invented references detectable.
 *
 * Output schemas keep every field required (using empty arrays / strings
 * instead of optional fields) so they map cleanly onto provider JSON-schema
 * modes. Zod remains the source of truth.
 */
import { z } from 'zod';
import {
  AI_BUDGETS,
  AI_CONTRACT_VERSION,
  ASSESSMENT_FORMATS,
  DOCUMENT_FORMATS,
  DOCUMENT_KINDS,
  FAMILIARITY_LEVELS,
  INTEREST_CATEGORIES,
  RELATION_TYPES,
  STRUCTURAL_THEMES,
} from '../constants';
import { UuidSchema } from './common';
import { DiagnosticOutputSchema, DiagnosticPingInputSchema, DiagnosticPingParamsSchema } from './ai';

const key = (prefix: string) => z.string().regex(new RegExp(`^${prefix}\\d{1,3}$`), `Expected a ${prefix}n key`);
export const SourceKeySchema = key('S');
export const ConceptKeySchema = key('C');
export const InterestKeySchema = key('I');
export const PairKeySchema = key('P');

const text = (max: number) => z.string().max(max);
const nonEmpty = (max: number) => z.string().trim().min(1).max(max);
const Provenance = z.enum(['student_stated', 'inferred']);
const Theme = z.enum(STRUCTURAL_THEMES);

// -------------------------------------------------------- profile.normalize

export const ProfileNormalizeInputSchema = z
  .strictObject({
    source: z.enum(['imported_markdown', 'interview']),
    markdown: text(AI_BUDGETS.profileMarkdownMaxChars).optional(),
    answers: z
      .array(z.strictObject({ question: nonEmpty(300), answer: nonEmpty(AI_BUDGETS.interviewAnswerMaxChars) }))
      .max(12)
      .optional(),
  })
  .refine((input) => (input.source === 'imported_markdown' ? Boolean(input.markdown?.trim()) : (input.answers?.length ?? 0) > 0), {
    message: 'Provide markdown for imports or at least one answered interview question',
  });

export const NormalizedInterestSchema = z.strictObject({
  name: nonEmpty(120),
  description: text(400),
  category: z.enum(INTEREST_CATEGORIES),
  importance: z.number().int().min(1).max(5),
  familiarity: z.enum(FAMILIARITY_LEVELS),
  vocabulary: z.array(nonEmpty(80)).max(12),
  examples: z.array(nonEmpty(200)).max(8),
  relatedInterestNames: z.array(nonEmpty(120)).max(8),
  structuralThemes: z.array(Theme).max(5),
  provenance: Provenance,
});

const ProfileStatement = z.strictObject({ text: nonEmpty(400), provenance: Provenance });

export const ProfileNormalizeOutputSchema = z.strictObject({
  summary: text(800),
  interests: z.array(NormalizedInterestSchema).max(25),
  goals: z.array(ProfileStatement).max(15),
  existingKnowledge: z.array(ProfileStatement).max(15),
  projects: z.array(z.strictObject({ name: nonEmpty(120), description: text(400), provenance: Provenance })).max(15),
  explanationPreferences: z.array(ProfileStatement).max(15),
  strugglesWith: z.array(ProfileStatement).max(15),
  uncertainties: z.array(nonEmpty(400)).max(15),
});

// ------------------------------------------------------- document.classify

export const DocumentClassifyInputSchema = z.strictObject({
  fileName: nonEmpty(255),
  format: z.enum(DOCUMENT_FORMATS),
  headings: z.array(text(200)).max(30),
  excerpt: text(AI_BUDGETS.classifyExcerptMaxChars),
});

export const DocumentClassifyOutputSchema = z.strictObject({
  kind: z.enum(DOCUMENT_KINDS),
  confidence: z.enum(['high', 'medium', 'low']),
  reason: text(300),
});

// -------------------------------------------------- course.extract_concepts

export const ExtractSourceSchema = z.strictObject({
  key: SourceKeySchema,
  headingPath: text(300),
  location: text(60),
  text: nonEmpty(AI_BUDGETS.extractionSourceMaxChars),
});

export const ExtractConceptsInputSchema = z
  .strictObject({
    courseTitle: nonEmpty(200),
    documentKind: z.enum(DOCUMENT_KINDS),
    sources: z.array(ExtractSourceSchema).min(1).max(3),
    /** Titles already known in this course, to encourage consistent naming. */
    existingConceptTitles: z.array(nonEmpty(60)).max(AI_BUDGETS.existingTitlesMax),
  })
  .refine((input) => input.sources.reduce((sum, s) => sum + s.text.length, 0) <= AI_BUDGETS.extractionTotalMaxChars, {
    message: `Sources exceed ${AI_BUDGETS.extractionTotalMaxChars} characters`,
    path: ['sources'],
  })
  .refine((input) => new Set(input.sources.map((s) => s.key)).size === input.sources.length, {
    message: 'Source keys must be unique',
    path: ['sources'],
  });

export const ChunkAssessmentSchema = z.strictObject({
  sourceKey: SourceKeySchema,
  contentType: z.enum(['examinable_content', 'supplementary', 'assessment_only', 'administrative', 'needs_visual', 'empty']),
  note: text(300),
});

export const ExtractedConceptSchema = z.strictObject({
  title: nonEmpty(120),
  definition: text(800),
  plainSummary: text(600),
  learningObjectives: z.array(nonEmpty(300)).min(1).max(8),
  keyFacts: z.array(nonEmpty(300)).max(10),
  keyTerms: z.array(nonEmpty(80)).max(12),
  formulas: z.array(nonEmpty(200)).max(6),
  prerequisiteTitles: z.array(nonEmpty(120)).max(8),
  relatedTitles: z.array(nonEmpty(120)).max(8),
  examples: z.array(nonEmpty(300)).max(6),
  assessmentFormats: z.array(z.enum(ASSESSMENT_FORMATS)).max(9),
  complexity: z.number().int().min(1).max(5),
  estimatedMinutes: z.number().int().min(3).max(60),
  requiresDiagram: z.boolean(),
  mechanismTags: z.array(Theme).max(5),
  topic: text(80),
  sourceKeys: z.array(SourceKeySchema).min(1).max(3),
  /** Verbatim quote from a cited source; checked by the gateway. */
  evidenceQuote: nonEmpty(400),
  uncertainties: z.array(nonEmpty(300)).max(5),
});

export const ExtractConceptsOutputSchema = z.strictObject({
  chunkAssessments: z.array(ChunkAssessmentSchema).max(3),
  concepts: z.array(ExtractedConceptSchema).max(15),
});

// --------------------------------------------- course.consolidate_concepts

const ConsolidateConceptSchema = z.strictObject({ title: nonEmpty(120), definition: text(400), topic: text(80) });

export const ConsolidateInputSchema = z.strictObject({
  pairs: z
    .array(z.strictObject({ pairKey: PairKeySchema, a: ConsolidateConceptSchema, b: ConsolidateConceptSchema }))
    .min(1)
    .max(AI_BUDGETS.consolidationPairsMax),
});

export const ConsolidateOutputSchema = z.strictObject({
  decisions: z
    .array(
      z.strictObject({
        pairKey: PairKeySchema,
        decision: z.enum(['same_concept', 'distinct', 'uncertain']),
        reason: text(300),
        preferredTitle: text(120),
      }),
    )
    .max(AI_BUDGETS.consolidationPairsMax),
});

// ---------------------------------------------- course.infer_relationships

export const RelationshipsInputSchema = z.strictObject({
  courseTitle: nonEmpty(200),
  concepts: z
    .array(z.strictObject({ key: ConceptKeySchema, title: nonEmpty(120), definition: text(250), topic: text(80) }))
    .min(2)
    .max(AI_BUDGETS.relationshipConceptsMax),
});

export const RelationshipsOutputSchema = z.strictObject({
  relationships: z
    .array(
      z.strictObject({
        from: ConceptKeySchema,
        to: ConceptKeySchema,
        type: z.enum(RELATION_TYPES),
        rationale: text(300),
        confidence: z.enum(['high', 'medium', 'low']),
      }),
    )
    .max(150),
});

// ------------------------------------------------- course.map_exam_scope

export const ExamScopeInputSchema = z.strictObject({
  outline: z
    .array(z.strictObject({ key: SourceKeySchema, location: text(60), text: nonEmpty(AI_BUDGETS.scopeOutlineTotalMaxChars) }))
    .min(1)
    .max(2)
    .refine((blocks) => blocks.reduce((sum, b) => sum + b.text.length, 0) <= AI_BUDGETS.scopeOutlineTotalMaxChars, {
      message: `Outline exceeds ${AI_BUDGETS.scopeOutlineTotalMaxChars} characters`,
    }),
  concepts: z
    .array(z.strictObject({ key: ConceptKeySchema, title: nonEmpty(120), topic: text(80) }))
    .max(AI_BUDGETS.scopeConceptsMax),
});

export const ExamScopeOutputSchema = z.strictObject({
  objectives: z
    .array(
      z.strictObject({
        statement: nonEmpty(400),
        sourceKey: SourceKeySchema,
        /** Verbatim quote from the outline; checked by the gateway. */
        evidenceQuote: nonEmpty(400),
        relevance: z.enum(['explicitly_examinable', 'explicitly_excluded']),
        conceptKeys: z.array(ConceptKeySchema).max(20),
      }),
    )
    .max(40),
  unmappedOutlineTopics: z.array(nonEmpty(200)).max(20),
});

// ------------------------------------------- personalization.generate_context

export const PersonalizationInputSchema = z.strictObject({
  concept: z.strictObject({
    title: nonEmpty(120),
    definition: text(600),
    learningObjectives: z.array(nonEmpty(300)).max(6),
    keyTerms: z.array(nonEmpty(80)).max(10),
  }),
  sources: z
    .array(z.strictObject({ key: SourceKeySchema, text: nonEmpty(AI_BUDGETS.personalizationSourceMaxChars) }))
    .min(1)
    .max(3),
  /** Only approved interests the client selected as relevant. Never the whole profile. */
  interests: z
    .array(
      z.strictObject({
        key: InterestKeySchema,
        name: nonEmpty(120),
        description: text(300),
        familiarity: z.enum(FAMILIARITY_LEVELS),
        vocabulary: z.array(nonEmpty(80)).max(8),
        examples: z.array(nonEmpty(200)).max(6),
      }),
    )
    .min(1)
    .max(3),
  profileSummary: text(400),
});

export const PersonalizationOutputSchema = z.strictObject({
  recommendation: z.enum(['personalize', 'conventional']),
  recommendationReason: text(400),
  contexts: z
    .array(
      z.strictObject({
        interestKeys: z.array(InterestKeySchema).min(1).max(3),
        teachingContext: nonEmpty(1200),
        academicMechanism: nonEmpty(400),
        correspondences: z.array(z.strictObject({ familiar: nonEmpty(200), academic: nonEmpty(200) })).min(1).max(6),
        limitations: z.array(nonEmpty(300)).min(1).max(5),
        requiredDistinction: text(400),
        accuracyCheck: text(300),
      }),
    )
    .max(2),
  conventionalExplanation: text(800),
  sourceKeys: z.array(SourceKeySchema).max(3),
});

// --------------------------------------------------------------- registry

const request = <Op extends string, I extends z.ZodType>(operation: Op, input: I) =>
  z.strictObject({
    requestId: UuidSchema,
    operation: z.literal(operation),
    schemaVersion: z.literal(AI_CONTRACT_VERSION),
    input,
    params: DiagnosticPingParamsSchema.optional(),
  });

export const AI_OPERATION_CONTRACTS = {
  'diagnostic.ping': { input: DiagnosticPingInputSchema, output: DiagnosticOutputSchema },
  'profile.normalize': { input: ProfileNormalizeInputSchema, output: ProfileNormalizeOutputSchema },
  'document.classify': { input: DocumentClassifyInputSchema, output: DocumentClassifyOutputSchema },
  'course.extract_concepts': { input: ExtractConceptsInputSchema, output: ExtractConceptsOutputSchema },
  'course.consolidate_concepts': { input: ConsolidateInputSchema, output: ConsolidateOutputSchema },
  'course.infer_relationships': { input: RelationshipsInputSchema, output: RelationshipsOutputSchema },
  'course.map_exam_scope': { input: ExamScopeInputSchema, output: ExamScopeOutputSchema },
  'personalization.generate_context': { input: PersonalizationInputSchema, output: PersonalizationOutputSchema },
} as const;

export type AiOperationContracts = typeof AI_OPERATION_CONTRACTS;
export type OperationInput<Op extends keyof AiOperationContracts> = z.infer<AiOperationContracts[Op]['input']>;
export type OperationOutput<Op extends keyof AiOperationContracts> = z.infer<AiOperationContracts[Op]['output']>;

export const DiagnosticPingRequestSchema = request('diagnostic.ping', DiagnosticPingInputSchema);

/** All requests the browser may send. */
export const AiRequestSchema = z.discriminatedUnion('operation', [
  DiagnosticPingRequestSchema,
  request('profile.normalize', ProfileNormalizeInputSchema),
  request('document.classify', DocumentClassifyInputSchema),
  request('course.extract_concepts', ExtractConceptsInputSchema),
  request('course.consolidate_concepts', ConsolidateInputSchema),
  request('course.infer_relationships', RelationshipsInputSchema),
  request('course.map_exam_scope', ExamScopeInputSchema),
  request('personalization.generate_context', PersonalizationInputSchema),
]);

export const requestSchemaFor = (operation: keyof AiOperationContracts) =>
  request(operation, AI_OPERATION_CONTRACTS[operation].input as z.ZodType);
