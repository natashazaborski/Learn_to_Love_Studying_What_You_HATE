/**
 * SYNTHETIC DEVELOPMENT FIXTURES — NOT REAL STUDENT DATA.
 *
 * Everything in this file is invented for development, demos and tests. The
 * lecture text is a short original summary of introductory macroeconomics,
 * not copied course material. IDs are fixed so that loading the demo twice is
 * idempotent and tests are deterministic.
 */
import {
  PIPELINE_VERSIONS,
  normalizeTitle,
  scoreRubric,
  type Interest,
  type Concept,
  type ConceptDependency,
  type Course,
  type DiagnosticOutput,
  type DocumentBlob,
  type DocumentChunk,
  type Evaluation,
  type Exam,
  type GradingRubric,
  type LearningProfile,
  type Question,
  type SourceDocument,
  type SourceReference,
  type StudentResponse,
} from '@study-coach/core';

export const SYNTHETIC_LABEL = 'Synthetic demo data';

/** Deterministic RFC 4122 v4-shaped UUIDs in a recognisable "5ca1ab1e-5eed" namespace. */
const sid = (n: number): string => `5ca1ab1e-5eed-4000-8000-${n.toString(16).padStart(12, '0')}`;

export const SYNTHETIC_IDS = {
  profile: sid(1),
  interests: {
    ai: sid(11),
    entrepreneurship: sid(12),
    productivity: sid(13),
    gymnastics: sid(14),
    startups: sid(15),
  },
  course: sid(100),
  document: sid(200),
  blob: sid(201),
  chunks: { inflation: sid(300), adas: sid(301), causes: sid(302), deflationPolicy: sid(303), ratesProductivity: sid(304) },
  concepts: {
    inflation: sid(400),
    demandPull: sid(401),
    costPush: sid(402),
    deflation: sid(403),
    monetaryPolicy: sid(404),
    aggregateDemand: sid(405),
    aggregateSupply: sid(406),
    disinflation: sid(407),
    interestRates: sid(408),
    productivity: sid(409),
  },
  exam: sid(500),
  question: sid(600),
  rubric: sid(601),
  response: sid(700),
  evaluation: sid(800),
} as const;

interface ChunkSpec {
  id: string;
  heading: string;
  text: string;
}

const CHUNKS: ChunkSpec[] = [
  {
    id: SYNTHETIC_IDS.chunks.inflation,
    heading: 'Inflation',
    text:
      'Inflation is a sustained increase in the general price level of goods and services in an economy over a period of time. ' +
      'A rise in the price of a single product is not, by itself, inflation. Inflation reduces the purchasing power of money.',
  },
  {
    id: SYNTHETIC_IDS.chunks.adas,
    heading: 'Aggregate demand and aggregate supply',
    text:
      'Aggregate demand is the total spending on final goods and services in an economy at a given price level. ' +
      'Aggregate supply is the total output that firms are willing and able to produce at a given price level. ' +
      'In the short run, the economy has limited productive capacity.',
  },
  {
    id: SYNTHETIC_IDS.chunks.causes,
    heading: 'Demand-pull and cost-push inflation',
    text:
      "Demand-pull inflation occurs when aggregate demand grows faster than the economy's capacity to produce, so the general price level rises. " +
      'Cost-push inflation occurs when production costs such as wages or energy rise, reducing aggregate supply and pushing the general price level up.',
  },
  {
    id: SYNTHETIC_IDS.chunks.deflationPolicy,
    heading: 'Deflation and monetary policy',
    text:
      'Deflation is a sustained decrease in the general price level. ' +
      "Monetary policy is the central bank's use of interest rates and the money supply to influence aggregate demand. " +
      'Raising interest rates tends to reduce spending and ease demand-pull inflationary pressure.',
  },
  {
    id: SYNTHETIC_IDS.chunks.ratesProductivity,
    heading: 'Disinflation, interest rates and productivity',
    text:
      'Disinflation is a fall in the rate of inflation while prices are still rising. ' +
      'The real interest rate is the nominal interest rate minus the inflation rate. ' +
      'Productivity growth is an increase in output per worker, which expands aggregate supply over time.',
  },
];

export const SYNTHETIC_LECTURE_TITLE = 'Synthetic Lecture 6: Inflation and its causes';
export const SYNTHETIC_LECTURE_MARKDOWN =
  `# ${SYNTHETIC_LECTURE_TITLE}\n\n> ${SYNTHETIC_LABEL}. Written for development; not real course material.\n\n` +
  CHUNKS.map((chunk) => `## ${chunk.heading}\n\n${chunk.text}`).join('\n\n') +
  '\n';

function chunkById(id: string): ChunkSpec {
  const chunk = CHUNKS.find((candidate) => candidate.id === id);
  if (!chunk) throw new Error(`Unknown synthetic chunk ${id}`);
  return chunk;
}

/** Builds a source reference whose excerpt is guaranteed to be an exact substring of the chunk. */
function ref(chunkId: string, excerpt: string): SourceReference {
  const chunk = chunkById(chunkId);
  if (!chunk.text.includes(excerpt)) throw new Error(`Excerpt not found in synthetic chunk ${chunkId}`);
  return { documentId: SYNTHETIC_IDS.document, chunkId, page: 1, excerpt };
}

/** Context the gateway sends with diagnostic.ping. Synthetic; contains no student content. */
export const SYNTHETIC_DIAGNOSTIC_CONTEXT = {
  documentId: SYNTHETIC_IDS.document,
  chunkId: SYNTHETIC_IDS.chunks.causes,
  heading: 'Demand-pull inflation',
  // Exactly one concept: a source describing several made models answer with one turn per concept (a JSON array).
  text: chunkById(SYNTHETIC_IDS.chunks.causes).text.split('. ')[0]! + '.',
  interest: 'artificial intelligence infrastructure',
} as const;

/** Synthetic tutoring turn: inflation explained through demand for AI infrastructure. */
export const SYNTHETIC_TUTOR_TURN: DiagnosticOutput = {
  isSyntheticContent: true,
  message: 'Synthetic tutoring response from the mock provider. No AI model was called.',
  tutorTurn: {
    action: 'TEACH_CONCEPT',
    conceptTitle: 'Demand-pull inflation',
    explanation:
      'Imagine every startup suddenly wants to train AI models at the same time. Demand for GPUs and data-centre time surges, ' +
      "but chips and data centres can't be built overnight, so providers raise prices as buyers compete for limited capacity. " +
      'Now picture that pattern across the whole economy: when total spending grows faster than the economy can produce, ' +
      'prices rise broadly. Economists call that demand-pull inflation.',
    analogyMapping: [
      { familiar: 'Startups competing for GPU time', academic: 'Rising aggregate demand' },
      { familiar: 'A fixed number of chips and data centres', academic: 'Limited short-run productive capacity' },
      { familiar: 'Compute prices rising for everyone', academic: 'A rising general price level' },
    ],
    limitation:
      'One market becoming expensive is not inflation. Inflation means the general price level rises across many goods and services, not just AI compute.',
    question:
      'Suppose demand for AI compute jumps tenfold while chip supply stays fixed. Is a higher price for GPU time enough to call it inflation? Explain what would need to happen across the economy.',
    sourceChunkId: SYNTHETIC_IDS.chunks.causes,
  },
};

export const SYNTHETIC_RUBRIC: GradingRubric = {
  id: SYNTHETIC_IDS.rubric,
  version: 1,
  passingThreshold: 0.7,
  elements: [
    {
      id: 'demand',
      description: 'Aggregate demand (total spending) rises',
      weight: 1,
      essential: true,
      acceptedVariants: ['total spending increases', 'demand across the economy rises'],
    },
    {
      id: 'capacity',
      description: 'Output cannot expand fast enough to meet the extra demand',
      weight: 1,
      essential: true,
      acceptedVariants: ['limited capacity', 'supply cannot keep up'],
    },
    {
      id: 'general-level',
      description: 'The general price level rises, not just one price',
      weight: 1,
      essential: true,
      acceptedVariants: ['prices rise across the economy', 'overall price level increases'],
    },
  ],
};

export const SYNTHETIC_STUDENT_ANSWER =
  'If demand for compute rises and the chips are limited, the price of GPU time goes up because there is scarcity.';

const CONCEPTS_BY_CHUNK: Record<string, string[]> = {
  [SYNTHETIC_IDS.chunks.inflation]: [SYNTHETIC_IDS.concepts.inflation],
  [SYNTHETIC_IDS.chunks.adas]: [SYNTHETIC_IDS.concepts.aggregateDemand, SYNTHETIC_IDS.concepts.aggregateSupply],
  [SYNTHETIC_IDS.chunks.causes]: [SYNTHETIC_IDS.concepts.demandPull, SYNTHETIC_IDS.concepts.costPush],
  [SYNTHETIC_IDS.chunks.deflationPolicy]: [SYNTHETIC_IDS.concepts.deflation, SYNTHETIC_IDS.concepts.monetaryPolicy],
  [SYNTHETIC_IDS.chunks.ratesProductivity]: [
    SYNTHETIC_IDS.concepts.disinflation,
    SYNTHETIC_IDS.concepts.interestRates,
    SYNTHETIC_IDS.concepts.productivity,
  ],
};

export interface SyntheticDemo {
  profile: LearningProfile;
  course: Course;
  document: SourceDocument;
  blob: DocumentBlob;
  chunks: DocumentChunk[];
  concepts: Concept[];
  dependencies: ConceptDependency[];
  exam: Exam;
  question: Question;
  response: StudentResponse;
  evaluation: Evaluation;
}

async function sha256Hex(data: ArrayBuffer | string): Promise<string> {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(data);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

const estimateTokens = (text: string): number => Math.ceil(text.length / 4);

/**
 * Builds the complete synthetic demo for a workspace. Pure apart from hashing;
 * nothing is written anywhere. Callers decide whether to persist it.
 */
export async function buildSyntheticDemo(workspaceId: string, now: Date = new Date()): Promise<SyntheticDemo> {
  const at = now.toISOString();
  const ids = SYNTHETIC_IDS;
  const interest = (
    id: string,
    name: string,
    importance: number,
    category: Interest['category'],
    examples: string[],
    structuralThemes: Interest['structuralThemes'],
  ): Interest => ({
    id,
    name,
    description: `${SYNTHETIC_LABEL}: interest in ${name.toLowerCase()}.`,
    category,
    importance,
    familiarity: 'intermediate',
    vocabulary: name.toLowerCase().split(/\s+/),
    examples,
    relatedInterestIds: [],
    structuralThemes,
    approvedForPersonalization: true,
    provenance: 'synthetic',
  });
  const item = (n: number, text: string) => ({ id: sid(n), text, provenance: 'synthetic' as const });

  const profile: LearningProfile = {
    id: ids.profile,
    workspaceId,
    version: 1,
    approvalStatus: 'approved',
    approvedAt: at,
    summary: `${SYNTHETIC_LABEL}. Interested in AI infrastructure, entrepreneurship and startups; prefers concrete business examples before theory.`,
    interests: [
      interest(ids.interests.ai, 'Artificial intelligence', 5, 'technology', ['AI infrastructure demand', 'GPU shortages', 'model training costs'], ['scarcity_and_competition', 'supply_and_demand', 'systems_and_networks']),
      interest(ids.interests.entrepreneurship, 'Entrepreneurship', 5, 'business', ['pricing a new product'], ['incentives_and_decisions', 'supply_and_demand']),
      interest(ids.interests.productivity, 'Small business productivity', 3, 'technology_and_business', ['workflow automation'], ['processes_and_sequences', 'growth_and_compounding']),
      interest(ids.interests.gymnastics, 'Gymnastics', 3, 'sport_and_movement', ['training load and recovery'], ['training_and_adaptation', 'balance_and_equilibrium']),
      interest(ids.interests.startups, 'Technology startups', 5, 'technology_and_business', ['fundraising cycles'], ['growth_and_compounding', 'risk_and_uncertainty']),
    ],
    goals: [item(20, 'Pass the synthetic introductory macroeconomics exam')],
    existingKnowledge: [item(21, 'Software subscription pricing')],
    projects: [],
    explanationPreferences: [item(22, 'Worked examples before theory'), item(23, 'Short written explanations')],
    strugglesWith: [item(24, 'Abstract macroeconomics definitions')],
    personalizationExclusions: [],
    uncertainties: [],
    personalizationEnabled: true,
    source: 'synthetic',
    createdAt: at,
    updatedAt: at,
  };

  const course: Course = {
    id: ids.course,
    workspaceId,
    title: 'Introductory Macroeconomics (synthetic demo)',
    courseCode: 'ECON 101-S',
    description: `${SYNTHETIC_LABEL}: a small invented course used to demonstrate the study coach.`,
    selfConfidence: 2,
    isSynthetic: true,
    createdAt: at,
    updatedAt: at,
  };

  const lectureBytes = new TextEncoder().encode(SYNTHETIC_LECTURE_MARKDOWN);
  const lectureBuffer = lectureBytes.buffer.slice(
    lectureBytes.byteOffset,
    lectureBytes.byteOffset + lectureBytes.byteLength,
  ) as ArrayBuffer;

  const blob: DocumentBlob = {
    id: ids.blob,
    courseId: ids.course,
    ownerType: 'document',
    ownerId: ids.document,
    mimeType: 'text/markdown',
    sizeBytes: lectureBuffer.byteLength,
    data: lectureBuffer,
    createdAt: at,
  };

  const document: SourceDocument = {
    id: ids.document,
    workspaceId,
    courseId: ids.course,
    title: SYNTHETIC_LECTURE_TITLE,
    fileName: 'synthetic-lecture-06-inflation.md',
    mimeType: 'text/markdown',
    format: 'markdown',
    sizeBytes: lectureBuffer.byteLength,
    contentHash: await sha256Hex(lectureBuffer),
    kind: 'lecture_notes',
    classification: { source: 'default', confidence: 'high', reason: 'Synthetic demo lecture' },
    status: 'completed',
    blobId: ids.blob,
    requiresVisualExtraction: false,
    visualRegions: [],
    extractionWarnings: [],
    excludedFromScope: false,
    parserVersion: PIPELINE_VERSIONS.parser,
    chunkingVersion: PIPELINE_VERSIONS.chunking,
    isSynthetic: true,
    createdAt: at,
    updatedAt: at,
  };

  const chunks: DocumentChunk[] = await Promise.all(
    CHUNKS.map(async (chunk, ordinal) => ({
      id: chunk.id,
      courseId: ids.course,
      documentId: ids.document,
      ordinal,
      text: chunk.text,
      contentHash: await sha256Hex(chunk.text),
      heading: chunk.heading,
      headingPath: [chunk.heading],
      tokenEstimate: estimateTokens(chunk.text),
      contentKind: 'content' as const,
      status: 'extracted' as const,
      coverage: 'contributed' as const,
      conceptIds: CONCEPTS_BY_CHUNK[chunk.id] ?? [],
      warnings: [],
      parserVersion: PIPELINE_VERSIONS.parser,
      chunkingVersion: PIPELINE_VERSIONS.chunking,
      createdAt: at,
      updatedAt: at,
    })),
  );

  const c = ids.concepts;
  const concept = (
    id: string,
    title: string,
    definition: string,
    sources: SourceReference[],
    formats: Concept['assessmentFormats'],
    mechanismTags: Concept['mechanismTags'] = [],
  ): Concept => ({
    id,
    courseId: ids.course,
    title,
    normalizedTitle: normalizeTitle(title),
    aliases: [],
    topic: 'Inflation',
    canonicalDefinition: definition,
    plainSummary: definition,
    learningObjectives: [`Explain ${title.toLowerCase()} in your own words and recognise it in a new scenario.`],
    facts: [],
    keyTerms: [title.toLowerCase()],
    formulas: [],
    examples: [],
    sources,
    prerequisiteCandidates: [],
    relatedCandidates: [],
    examRelevance: 'LIKELY_RELEVANT',
    examRelevanceEvidence: ['Provisional: covered in the synthetic lecture.'],
    priorityReason: 'Listed in the synthetic lecture.',
    complexity: 2,
    estimatedMinutes: 10,
    assessmentFormats: formats,
    requiresVisuals: false,
    mechanismTags,
    extractionWarnings: [],
    conflicts: [],
    reviewStatus: 'unreviewed',
    origin: 'synthetic',
    studentEditedFields: [],
    mergedFromIds: [],
    isSynthetic: true,
    createdAt: at,
    updatedAt: at,
  });

  const concepts: Concept[] = [
    concept(
      c.inflation,
      'Inflation',
      'A sustained increase in the general price level of goods and services in an economy over a period of time.',
      [ref(ids.chunks.inflation, 'A rise in the price of a single product is not, by itself, inflation.')],
      ['DEFINITION', 'SHORT_ANSWER'],
    ),
    concept(
      c.aggregateDemand,
      'Aggregate demand',
      'The total spending on final goods and services in an economy at a given price level.',
      [ref(ids.chunks.adas, 'Aggregate demand is the total spending on final goods and services')],
      ['DEFINITION', 'DIAGRAM'],
    ),
    concept(
      c.aggregateSupply,
      'Aggregate supply',
      'The total output that firms are willing and able to produce at a given price level.',
      [ref(ids.chunks.adas, 'In the short run, the economy has limited productive capacity.')],
      ['DEFINITION', 'DIAGRAM'],
    ),
    concept(
      c.demandPull,
      'Demand-pull inflation',
      "Inflation caused by aggregate demand growing faster than the economy's capacity to produce.",
      [ref(ids.chunks.causes, "Demand-pull inflation occurs when aggregate demand grows faster than the economy's capacity to produce")],
      ['SCENARIO', 'SHORT_ANSWER', 'DIAGRAM'],
      ['supply_and_demand', 'scarcity_and_competition', 'cause_and_effect_chains'],
    ),
    concept(
      c.costPush,
      'Cost-push inflation',
      'Inflation caused by rising production costs that reduce aggregate supply.',
      [ref(ids.chunks.causes, 'Cost-push inflation occurs when production costs such as wages or energy rise')],
      ['SCENARIO', 'COMPARISON'],
    ),
    concept(
      c.deflation,
      'Deflation',
      'A sustained decrease in the general price level.',
      [ref(ids.chunks.deflationPolicy, 'Deflation is a sustained decrease in the general price level.')],
      ['DEFINITION', 'COMPARISON'],
    ),
    concept(
      c.monetaryPolicy,
      'Monetary policy',
      "The central bank's use of interest rates and the money supply to influence aggregate demand.",
      [ref(ids.chunks.deflationPolicy, 'Raising interest rates tends to reduce spending and ease demand-pull inflationary pressure.')],
      ['SHORT_ANSWER', 'SCENARIO'],
      ['incentives_and_decisions', 'cause_and_effect_chains'],
    ),
    concept(
      c.disinflation,
      'Disinflation',
      'A fall in the rate of inflation while prices are still rising.',
      [ref(ids.chunks.ratesProductivity, 'Disinflation is a fall in the rate of inflation while prices are still rising.')],
      ['DEFINITION', 'COMPARISON'],
      ['measurement_and_comparison'],
    ),
    concept(
      c.interestRates,
      'Real and nominal interest rates',
      'The real interest rate is the nominal interest rate minus the inflation rate.',
      [ref(ids.chunks.ratesProductivity, 'The real interest rate is the nominal interest rate minus the inflation rate.')],
      ['CALCULATION', 'DEFINITION'],
      ['measurement_and_comparison'],
    ),
    concept(
      c.productivity,
      'Productivity growth',
      'An increase in output per worker, which expands aggregate supply over time.',
      [ref(ids.chunks.ratesProductivity, 'Productivity growth is an increase in output per worker')],
      ['DEFINITION', 'SCENARIO'],
      ['growth_and_compounding'],
    ),
  ];

  let edgeCounter = 900;
  const edge = (from: string, to: string, relation: ConceptDependency['relation'] = 'prerequisite'): ConceptDependency => ({
    id: sid(edgeCounter++),
    courseId: ids.course,
    fromConceptId: from,
    toConceptId: to,
    relation,
    origin: 'synthetic',
    status: 'active',
    evidence: 'Synthetic demo relationship.',
    confidence: 'high',
    createdAt: at,
    updatedAt: at,
  });
  const dependencies: ConceptDependency[] = [
    edge(c.inflation, c.demandPull),
    edge(c.aggregateDemand, c.demandPull),
    edge(c.aggregateSupply, c.demandPull),
    edge(c.inflation, c.costPush),
    edge(c.aggregateSupply, c.costPush),
    edge(c.inflation, c.deflation),
    edge(c.aggregateDemand, c.monetaryPolicy),
    edge(c.demandPull, c.monetaryPolicy),
    edge(c.inflation, c.disinflation),
    edge(c.inflation, c.interestRates),
    edge(c.aggregateSupply, c.productivity),
    edge(c.demandPull, c.costPush, 'contrasts_with'),
  ];

  const examDate = new Date(now.getTime() + 14 * 24 * 60 * 60 * 1000);
  examDate.setUTCHours(14, 0, 0, 0);
  const exam: Exam = {
    id: ids.exam,
    workspaceId,
    courseId: ids.course,
    title: 'Synthetic midterm',
    scheduledAt: examDate.toISOString(),
    timeZone: 'UTC',
    durationMinutes: 90,
    scopeNotes: 'Synthetic scope: lectures 1–6.',
    formats: ['MULTIPLE_CHOICE', 'SHORT_ANSWER', 'DIAGRAMS'],
    status: 'upcoming',
    createdAt: at,
    updatedAt: at,
  };

  const question: Question = {
    id: ids.question,
    courseId: ids.course,
    conceptIds: [c.demandPull],
    format: 'SCENARIO',
    mode: 'scaffolded',
    prompt: SYNTHETIC_TUTOR_TURN.tutorTurn.question,
    rubric: SYNTHETIC_RUBRIC,
    modelAnswer:
      'Not on its own. A higher price for GPU time is a change in one relative price. It becomes demand-pull inflation only if aggregate demand across the economy rises faster than overall productive capacity, so the general price level rises.',
    sources: [ref(ids.chunks.causes, "Demand-pull inflation occurs when aggregate demand grows faster than the economy's capacity to produce")],
    difficulty: 2,
    answerExposed: false,
    generation: { kind: 'synthetic_fixture', fixtureId: 'economics-demand-pull-q1' },
    createdAt: at,
    updatedAt: at,
  };

  const response: StudentResponse = {
    id: ids.response,
    courseId: ids.course,
    questionId: ids.question,
    content: { type: 'text', text: SYNTHETIC_STUDENT_ANSWER },
    hintsUsed: 0,
    idempotencyKey: `${ids.question}:1`,
    submittedAt: at,
    createdAt: at,
    updatedAt: at,
  };

  const elements: Evaluation['elements'] = [
    { elementId: 'demand', result: 'correct', evidence: 'demand for compute rises' },
    { elementId: 'capacity', result: 'correct', evidence: 'the chips are limited' },
    { elementId: 'general-level', result: 'missing', evidence: 'Only the price of GPU time is mentioned.' },
  ];

  const evaluation: Evaluation = {
    id: ids.evaluation,
    courseId: ids.course,
    conceptId: c.demandPull,
    questionId: ids.question,
    responseId: ids.response,
    elements,
    misconceptions: [
      {
        id: 'single-price-vs-general-level',
        description: 'Treats a price rise in one market as inflation.',
        correction: 'Inflation requires the general price level to rise across the economy.',
      },
    ],
    uncertain: false,
    feedback:
      'You identified the scarcity correctly. Now extend it: what has to happen across the whole economy, not just in the compute market, for this to count as inflation?',
    suggestedAction: 'ASK_PERSONALIZED_QUESTION',
    score: scoreRubric(SYNTHETIC_RUBRIC, elements),
    generation: { kind: 'synthetic_fixture', fixtureId: 'economics-demand-pull-eval1' },
    idempotencyKey: `${ids.response}:grade:1`,
    createdAt: at,
    updatedAt: at,
  };

  return { profile, course, document, blob, chunks, concepts, dependencies, exam, question, response, evaluation };
}
