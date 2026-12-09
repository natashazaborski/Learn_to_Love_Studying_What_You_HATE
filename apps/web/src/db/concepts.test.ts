import { describe, expect, it } from 'vitest';
import type { Concept } from '@study-coach/core';
import { addRelationship, addStudentConcept, createCourse, editConcept, mergeConcepts, removeRelationship, setConceptReviewStatus } from './index';
import { upsertEdges } from '../learning/knowledge-graph/relationships';
import { openWorkspace } from '../test/helpers';

async function setup() {
  const ctx = await openWorkspace();
  const course = await createCourse(ctx.db, ctx.workspace.id, { title: 'Econ' });
  const make = (title: string, definition = `${title} definition`) => addStudentConcept(ctx.db, course.id, { title, definition, learningObjectives: [`Define ${title}`] });
  return { ...ctx, course, make };
}

describe('concept editing', () => {
  it('records student edits and refuses a title that duplicates another concept', async () => {
    const { db, make } = await setup();
    const a = await make('Demand-pull inflation');
    await make('Cost-push inflation');
    const edited = await editConcept(db, a.id, { canonicalDefinition: 'My words', examRelevanceOverride: 'EXPLICITLY_EXAMINABLE' });
    expect(edited.studentEditedFields).toEqual(expect.arrayContaining(['canonicalDefinition', 'examRelevanceOverride']));
    expect(edited).toMatchObject({ reviewStatus: 'edited', examRelevance: 'EXPLICITLY_EXAMINABLE' });
    await expect(editConcept(db, a.id, { title: 'Cost-Push Inflation' })).rejects.toMatchObject({ code: 'CONFLICT' });
    const renamed = await editConcept(db, a.id, { title: 'Demand pull inflation (renamed)' });
    expect(renamed.aliases).toContain('Demand-pull inflation');
  });

  it('keeps removed concepts (hidden) so reprocessing cannot recreate them', async () => {
    const { db, make } = await setup();
    const a = await make('Inflation');
    await setConceptReviewStatus(db, a.id, 'rejected');
    expect((await db.concepts.get(a.id))?.reviewStatus).toBe('rejected');
  });
});

describe('merging concepts', () => {
  it('preserves sources, objectives, relationships and mastery on the target', async () => {
    const { db, course, make } = await setup();
    const pull = await make('Demand-pull inflation');
    const driven = await make('Demand-driven inflation');
    const ad = await make('Aggregate demand');
    await db.concepts.update(driven.id, { sources: [{ documentId: crypto.randomUUID(), chunkId: crypto.randomUUID(), excerpt: 'Demand-driven inflation is…' }] });
    await addRelationship(db, course.id, ad.id, driven.id, 'prerequisite');
    const at = new Date().toISOString();
    await db.masteryRecords.add({
      id: crypto.randomUUID(),
      courseId: course.id,
      conceptId: driven.id,
      state: 'INTRODUCED',
      dimensions: {
        factualRecall: { status: 'partial', evidenceCount: 1 },
        conceptualReasoning: { status: 'unassessed', evidenceCount: 0 },
        terminology: { status: 'unassessed', evidenceCount: 0 },
        application: { status: 'unassessed', evidenceCount: 0 },
        delayedRecall: { status: 'unassessed', evidenceCount: 0 },
      },
      createdAt: at,
      updatedAt: at,
    });
    const merged = await mergeConcepts(db, pull.id, driven.id);
    expect(merged.aliases).toContain('Demand-driven inflation');
    expect(merged.sources).toHaveLength(1);
    // The target's objectives were written by the student, so they are kept as-is.
    expect(merged.learningObjectives).toEqual(['Define Demand-pull inflation']);
    expect(merged.mergedFromIds).toContain(driven.id);
    expect(await db.concepts.get(driven.id)).toBeUndefined();
    const edges = await db.conceptDependencies.where('courseId').equals(course.id).toArray();
    expect(edges.map((e) => [e.fromConceptId, e.toConceptId])).toEqual([[ad.id, pull.id]]);
    const mastery = await db.masteryRecords.where('[courseId+conceptId]').equals([course.id, pull.id]).first();
    expect(mastery?.state).toBe('INTRODUCED');
  });
});

describe('relationships', () => {
  it('refuses self-relationships and circular prerequisites, and keeps removed edges as rejected', async () => {
    const { db, course, make } = await setup();
    const a = await make('A concept');
    const b = await make('B concept');
    const c = await make('C concept');
    await expect(addRelationship(db, course.id, a.id, a.id, 'related')).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await addRelationship(db, course.id, a.id, b.id, 'prerequisite');
    await addRelationship(db, course.id, b.id, c.id, 'prerequisite');
    await expect(addRelationship(db, course.id, c.id, a.id, 'prerequisite')).rejects.toMatchObject({ code: 'CONFLICT' });
    // General relationships may form cycles.
    await addRelationship(db, course.id, c.id, a.id, 'related');
    const edge = (await db.conceptDependencies.toArray()).find((e) => e.fromConceptId === a.id)!;
    await removeRelationship(db, edge.id);
    expect((await db.conceptDependencies.get(edge.id))?.status).toBe('rejected');
  });

  it('blocks AI-proposed cycles, ignores duplicates and never re-activates student-removed edges', async () => {
    const { db, course, make } = await setup();
    const [a, b, c] = (await Promise.all([make('Alpha'), make('Beta'), make('Gamma')])) as [Concept, Concept, Concept];
    const proposal = (from: Concept, to: Concept, confidence: 'high' | 'medium' | 'low' = 'medium') =>
      ({ from: from.id, to: to.id, relation: 'prerequisite', origin: 'ai', evidence: 'test', confidence }) as const;
    const first = await upsertEdges(db, course.id, [proposal(a, b, 'high'), proposal(b, c), proposal(c, a, 'low'), proposal(a, b)]);
    expect(first).toEqual({ added: 3, blocked: 1 });
    const blocked = (await db.conceptDependencies.toArray()).find((e) => e.fromConceptId === c.id)!;
    expect(blocked.status).toBe('cycle_blocked');

    const ab = (await db.conceptDependencies.toArray()).find((e) => e.fromConceptId === a.id)!;
    await removeRelationship(db, ab.id);
    await upsertEdges(db, course.id, [proposal(a, b, 'high')]);
    expect((await db.conceptDependencies.get(ab.id))?.status).toBe('rejected');
  });
});
