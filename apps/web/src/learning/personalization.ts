import {
  AI_BUDGETS,
  PersonalizationMappingSchema,
  canonicalJson,
  rankInterestsForConcept,
  type Concept,
  type InterestMatch,
  type LearningProfile,
  type PersonalizationMapping,
} from '@study-coach/core';
import type { StudyCoachDB } from '../db';
import { newId, nowIso, sha256Hex } from '../lib/crypto';
import type { AiLike } from '../ingestion/pipeline/types';
import type { ClientError } from '../providers/gateway-client';
import { buildBoundedContext, retrieveForConcept } from '../retrieval/search';

/** Hash of the concept fields a teaching context depends on; a change makes mappings stale. */
export function conceptFingerprint(concept: Concept): Promise<string> {
  return sha256Hex(
    canonicalJson({
      title: concept.title,
      definition: concept.canonicalDefinition,
      objectives: concept.learningObjectives,
      keyTerms: concept.keyTerms,
      sources: concept.sources.map((s) => s.chunkId).sort(),
    }),
  );
}

/** Local, free relevance between a concept and the student's approved interests. */
export function localInterestMatches(concept: Concept, profile: LearningProfile | undefined): InterestMatch[] {
  if (!profile || !profile.personalizationEnabled) return [];
  return rankInterestsForConcept(concept, profile.interests, profile.personalizationExclusions);
}

export type MappingStatus = 'current' | 'stale';

export async function mappingStatus(mapping: PersonalizationMapping, concept: Concept, profile: LearningProfile | undefined): Promise<MappingStatus> {
  if (!profile || mapping.profileVersion !== profile.version) return 'stale';
  return mapping.conceptFingerprint === (await conceptFingerprint(concept)) ? 'current' : 'stale';
}

export type GenerateResult = { ok: true; mapping: PersonalizationMapping } | { ok: false; error: ClientError };

/**
 * Generates a teaching context for one concept, on demand only (never for
 * every concept during ingestion, to protect free quota). Sends only:
 * the concept, up to three retrieved source excerpts, at most three approved
 * relevant interests and the short profile summary — never the full profile.
 */
export async function generateTeachingContext(
  db: StudyCoachDB,
  ai: AiLike,
  conceptId: string,
  options: { signal?: AbortSignal; regenerate?: boolean } = {},
): Promise<GenerateResult> {
  const concept = await db.concepts.get(conceptId);
  if (!concept) return { ok: false, error: { code: 'INVALID_REQUEST', message: 'Concept not found.', retryable: false } };
  const course = await db.courses.get(concept.courseId);
  const profile = course ? await db.profiles.where('workspaceId').equals(course.workspaceId).first() : undefined;
  if (!profile) return { ok: false, error: { code: 'INVALID_REQUEST', message: 'Create and approve a learning profile first.', retryable: false } };
  if (!profile.personalizationEnabled) return { ok: false, error: { code: 'INVALID_REQUEST', message: 'Personalization is switched off in your profile.', retryable: false } };

  const matches = localInterestMatches(concept, profile).slice(0, 3);
  if (matches.length === 0) return { ok: false, error: { code: 'INVALID_REQUEST', message: 'No approved interests are available for personalization.', retryable: false } };
  const interests = matches.map((m) => profile.interests.find((i) => i.id === m.interestId)!).filter(Boolean);

  const context = buildBoundedContext(await retrieveForConcept(db, concept, 5), AI_BUDGETS.personalizationSourceMaxChars * 3, 3);
  const sources = context.length > 0 ? context : [];
  const sourceInputs = sources.map((s, i) => ({ key: `S${i + 1}`, text: s.text.slice(0, AI_BUDGETS.personalizationSourceMaxChars) }));
  if (sourceInputs.length === 0) sourceInputs.push({ key: 'S1', text: (concept.canonicalDefinition || concept.title).slice(0, AI_BUDGETS.personalizationSourceMaxChars) });

  const result = await ai.call(
    'personalization.generate_context',
    {
      concept: {
        title: concept.title.slice(0, 120),
        definition: concept.canonicalDefinition.slice(0, 600),
        learningObjectives: concept.learningObjectives.slice(0, 6).map((o) => o.slice(0, 300)),
        keyTerms: concept.keyTerms.slice(0, 10).map((t) => t.slice(0, 80)),
      },
      sources: sourceInputs,
      interests: interests.map((interest, i) => ({
        key: `I${i + 1}`,
        name: interest.name,
        description: interest.description.slice(0, 300),
        familiarity: interest.familiarity,
        vocabulary: interest.vocabulary.slice(0, 8).map((v) => v.slice(0, 80)),
        examples: interest.examples.slice(0, 6).map((e) => e.slice(0, 200)),
      })),
      profileSummary: profile.summary.slice(0, 400),
    },
    { ...(options.signal ? { signal: options.signal } : {}), useCache: !options.regenerate },
  );
  if (!result.ok) return { ok: false, error: result.error };

  const interestByKey = new Map(interests.map((interest, i) => [`I${i + 1}`, interest.id]));
  const sourceByKey = new Map(sources.map((s, i) => [`S${i + 1}`, s.result.source]));
  const at = nowIso();
  const mapping = PersonalizationMappingSchema.parse({
    id: newId(),
    courseId: concept.courseId,
    conceptId: concept.id,
    interestIds: [...new Set(result.output.contexts.flatMap((c) => c.interestKeys.map((k) => interestByKey.get(k)).filter((v): v is string => Boolean(v))))].slice(0, 5),
    profileVersion: profile.version,
    conceptFingerprint: await conceptFingerprint(concept),
    recommendation: result.output.recommendation,
    recommendationReason: result.output.recommendationReason,
    contexts: result.output.contexts
      .map((c) => ({
        interestIds: c.interestKeys.map((k) => interestByKey.get(k)).filter((v): v is string => Boolean(v)),
        teachingContext: c.teachingContext,
        academicMechanism: c.academicMechanism,
        correspondences: c.correspondences,
        limitations: c.limitations,
        requiredDistinction: c.requiredDistinction,
        accuracyCheck: c.accuracyCheck,
      }))
      .filter((c) => c.interestIds.length > 0),
    conventionalExplanation: result.output.conventionalExplanation,
    sources: result.output.sourceKeys.map((k) => sourceByKey.get(k)).filter((s): s is NonNullable<typeof s> => Boolean(s)),
    generation: { kind: 'model', provider: result.provider, model: result.model, promptVersion: result.promptVersion, schemaVersion: 1, cached: result.cached },
    reviewStatus: 'unreviewed',
    createdAt: at,
    updatedAt: at,
  });
  await db.transaction('rw', db.personalizationMappings, async () => {
    // Keep approved mappings; replace unreviewed ones so the newest candidate is shown.
    await db.personalizationMappings.where('conceptId').equals(concept.id).filter((m) => m.reviewStatus !== 'approved').delete();
    await db.personalizationMappings.add(mapping);
  });
  return { ok: true, mapping };
}
