/**
 * Fixture integrity evals. These are the first entries in the evaluation suite
 * described in the master plan (§16): they check the properties every future
 * model-generated artifact must also satisfy (source grounding, rubric-derived
 * scores, evidence taken from the actual answer, clear synthetic labelling).
 */
import { describe, expect, it } from 'vitest';
import {
  ConceptDependencySchema,
  ConceptSchema,
  CourseSchema,
  DiagnosticOutputSchema,
  DocumentBlobSchema,
  DocumentChunkSchema,
  EvaluationSchema,
  ExamSchema,
  LearningProfileSchema,
  QuestionSchema,
  SourceDocumentSchema,
  StudentResponseSchema,
  scoreRubric,
} from '@study-coach/core';
import { SYNTHETIC_STUDENT_ANSWER, SYNTHETIC_TUTOR_TURN, buildSyntheticDemo } from '@study-coach/fixtures';

const workspaceId = '11111111-2222-4333-8444-555555555555';
const demo = await buildSyntheticDemo(workspaceId, new Date('2026-12-09T12:00:00Z'));

describe('synthetic economics fixtures', () => {
  it('validate against the shared record schemas', () => {
    LearningProfileSchema.parse(demo.profile);
    CourseSchema.parse(demo.course);
    SourceDocumentSchema.parse(demo.document);
    DocumentBlobSchema.parse(demo.blob);
    demo.chunks.forEach((chunk) => DocumentChunkSchema.parse(chunk));
    demo.concepts.forEach((concept) => ConceptSchema.parse(concept));
    demo.dependencies.forEach((edge) => ConceptDependencySchema.parse(edge));
    ExamSchema.parse(demo.exam);
    QuestionSchema.parse(demo.question);
    StudentResponseSchema.parse(demo.response);
    EvaluationSchema.parse(demo.evaluation);
    DiagnosticOutputSchema.parse(SYNTHETIC_TUTOR_TURN);
  });

  it('contain the required interests and concepts', () => {
    expect(demo.profile.interests.map((i) => i.label)).toEqual(
      expect.arrayContaining(['Artificial intelligence', 'Entrepreneurship', 'Small business productivity', 'Gymnastics', 'Technology startups']),
    );
    expect(demo.concepts.map((c) => c.title)).toEqual(
      expect.arrayContaining([
        'Inflation',
        'Demand-pull inflation',
        'Cost-push inflation',
        'Deflation',
        'Monetary policy',
        'Aggregate demand',
        'Aggregate supply',
      ]),
    );
  });

  it('are clearly labelled synthetic', () => {
    expect(demo.course.isSynthetic).toBe(true);
    expect(demo.document.isSynthetic).toBe(true);
    expect(demo.concepts.every((c) => c.isSynthetic)).toBe(true);
    expect(demo.profile.source).toBe('synthetic');
    expect(demo.profile.interests.every((i) => i.provenance === 'synthetic')).toBe(true);
    expect(demo.course.title).toMatch(/synthetic/i);
    expect(SYNTHETIC_TUTOR_TURN.isSyntheticContent).toBe(true);
  });

  it('cite only sources that exist, with excerpts quoted exactly from the chunk', () => {
    const chunks = new Map(demo.chunks.map((chunk) => [chunk.id, chunk]));
    const refs = [...demo.concepts.flatMap((c) => c.sources), ...demo.question.sources];
    expect(refs.length).toBeGreaterThan(0);
    for (const ref of refs) {
      expect(ref.documentId).toBe(demo.document.id);
      const chunk = chunks.get(ref.chunkId);
      expect(chunk, `chunk ${ref.chunkId}`).toBeDefined();
      expect(chunk!.text).toContain(ref.excerpt);
    }
    expect(chunks.has(SYNTHETIC_TUTOR_TURN.tutorTurn.sourceChunkId)).toBe(true);
  });

  it('have an acyclic prerequisite graph over known concepts', () => {
    const ids = new Set(demo.concepts.map((c) => c.id));
    const edges = demo.dependencies.filter((e) => e.relation === 'prerequisite');
    for (const edge of edges) expect(ids.has(edge.fromConceptId) && ids.has(edge.toConceptId)).toBe(true);
    const visiting = new Set<string>();
    const done = new Set<string>();
    const visit = (id: string): void => {
      if (done.has(id)) return;
      if (visiting.has(id)) throw new Error(`cycle at ${id}`);
      visiting.add(id);
      edges.filter((e) => e.fromConceptId === id).forEach((e) => visit(e.toConceptId));
      visiting.delete(id);
      done.add(id);
    };
    ids.forEach(visit);
  });

  it('score the evaluation from the rubric, not from model confidence', () => {
    expect(demo.evaluation.score).toEqual(scoreRubric(demo.question.rubric, demo.evaluation.elements));
    expect(demo.evaluation.score.passed).toBe(false);
    expect(demo.evaluation.elements.map((e) => e.elementId).sort()).toEqual(demo.question.rubric.elements.map((e) => e.id).sort());
  });

  it('only use evidence that actually appears in the student answer', () => {
    for (const element of demo.evaluation.elements.filter((e) => e.result === 'correct' || e.result === 'partial')) {
      expect(SYNTHETIC_STUDENT_ANSWER).toContain(element.evidence);
    }
  });

  it('contain no credential-like strings', () => {
    const serialized = JSON.stringify({ ...demo, blob: undefined, tutor: SYNTHETIC_TUTOR_TURN });
    expect(serialized).not.toMatch(/gsk_[A-Za-z0-9]{10,}|sk-[A-Za-z0-9]{10,}|AIza[0-9A-Za-z_-]{20,}/);
  });
});
