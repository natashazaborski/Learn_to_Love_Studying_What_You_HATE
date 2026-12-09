/**
 * End-to-end pipeline evaluation with the deterministic mock provider:
 * real parsing of synthetic PDF/PPTX/DOCX/Markdown/text files, the real job
 * queue and graph builder, and the real gateway (contracts, grounding checks).
 *
 * These results measure the pipeline's plumbing and safety properties. They
 * say nothing about live model quality (see tests/live for that).
 */
import { describe, expect, it } from 'vitest';
import {
  SYNTHETIC_COURSE_FILES,
  SYNTHETIC_PROFILE_MARKDOWN,
  CONTRASTING_PROFILE_MARKDOWN,
} from '@study-coach/fixtures';
import { quoteAppearsIn, topologicalOrder } from '@study-coach/core';
import { approveDraft, createProfileDraft, listConcepts, editConcept } from '../../apps/web/src/db';
import { normalizeDraft } from '../../apps/web/src/features/profile/profile-service';
import { rebuildCourseGraph, uploadFiles } from '../../apps/web/src/ingestion/upload';
import { computeCoverageReport } from '../../apps/web/src/learning/coverage';
import { generateTeachingContext } from '../../apps/web/src/learning/personalization';
import { searchCourse } from '../../apps/web/src/retrieval/search';
import { setupPipeline } from './helpers';

async function processSyntheticCourse() {
  const ctx = await setupPipeline();
  const outcomes = await uploadFiles(
    ctx.db,
    ctx.course.id,
    SYNTHETIC_COURSE_FILES.map((f) => ({ name: f.name, bytes: f.bytes() })),
  );
  expect(outcomes.every((o) => o.status === 'queued')).toBe(true);
  await ctx.runner.drain();
  return ctx;
}

const byTitle = async (ctx: Awaited<ReturnType<typeof setupPipeline>>) =>
  new Map((await listConcepts(ctx.db, ctx.course.id)).map((c) => [c.title.toLowerCase(), c]));

describe('synthetic course ingestion (mock provider)', () => {
  it('parses every format, classifies documents and completes all jobs', async () => {
    const ctx = await processSyntheticCourse();
    const docs = await ctx.db.documents.where('courseId').equals(ctx.course.id).toArray();
    const kinds = Object.fromEntries(docs.map((d) => [d.fileName, d.kind]));
    expect(kinds).toMatchObject({
      'econ101-exam-outline.md': 'exam_outline',
      'lecture-06-inflation-slides.pptx': 'lecture_slides',
      'lecture-07-notes.pdf': 'lecture_notes',
      'practice-final-exam.docx': 'practice_assessment',
    });
    expect(docs.every((d) => ['completed', 'requires_visual_extraction'].includes(d.status))).toBe(true);
    const jobs = await ctx.db.localJobs.toArray();
    expect(jobs.every((j) => j.status === 'succeeded')).toBe(true);
    // Image-dependent content is flagged, never silently dropped.
    expect(docs.find((d) => d.format === 'pptx')?.visualRegions.some((r) => r.slide === 6)).toBe(true);
    expect(docs.find((d) => d.format === 'pdf')?.visualRegions.some((r) => r.page === 3)).toBe(true);
  });

  it('extracts the examinable concepts and keeps closely related ones separate', async () => {
    const ctx = await processSyntheticCourse();
    const concepts = await byTitle(ctx);
    for (const title of ['inflation', 'aggregate demand', 'aggregate supply', 'demand-pull inflation', 'cost-push inflation', 'deflation', 'disinflation', 'monetary policy', 'nominal interest rate', 'real interest rate', 'productivity growth']) {
      expect(concepts.has(title), title).toBe(true);
    }
    expect(concepts.get('demand-pull inflation')!.id).not.toBe(concepts.get('cost-push inflation')!.id);
    expect(concepts.get('deflation')!.id).not.toBe(concepts.get('disinflation')!.id);
  });

  it('offers the deliberate duplicate for review instead of merging it silently', async () => {
    const ctx = await processSyntheticCourse();
    const concepts = await byTitle(ctx);
    const pull = concepts.get('demand-pull inflation')!;
    const driven = concepts.get('demand-driven inflation')!;
    const suggestions = await ctx.db.mergeSuggestions.where('courseId').equals(ctx.course.id).toArray();
    expect(suggestions.some((s) => s.status === 'pending' && [s.conceptIdA, s.conceptIdB].sort().join() === [pull.id, driven.id].sort().join())).toBe(true);
    expect(suggestions.some((s) => s.decision === 'same_concept' && s.status === 'accepted')).toBe(false);
  });

  it('grounds every concept in real chunks with verbatim evidence and page/slide provenance', async () => {
    const ctx = await processSyntheticCourse();
    const chunks = new Map((await ctx.db.chunks.where('courseId').equals(ctx.course.id).toArray()).map((c) => [c.id, c]));
    const concepts = await listConcepts(ctx.db, ctx.course.id);
    for (const concept of concepts) {
      expect(concept.sources.length, concept.title).toBeGreaterThan(0);
      for (const source of concept.sources) {
        const chunk = chunks.get(source.chunkId);
        expect(chunk, `${concept.title} cites a missing chunk`).toBeDefined();
        expect(quoteAppearsIn(source.excerpt, chunk!.text), concept.title).toBe(true);
      }
    }
    const real = concepts.find((c) => c.title === 'Real interest rate')!;
    expect(real.sources[0]!.page).toBe(2);
    const pull = concepts.find((c) => c.title === 'Demand-pull inflation')!;
    expect(pull.sources[0]!.slide).toBeGreaterThanOrEqual(3);
  });

  it('builds an acyclic prerequisite graph with a deterministic study order', async () => {
    const ctx = await processSyntheticCourse();
    const concepts = await listConcepts(ctx.db, ctx.course.id);
    const edges = (await ctx.db.conceptDependencies.where('courseId').equals(ctx.course.id).toArray()).filter((e) => e.relation === 'prerequisite' && e.status === 'active');
    expect(edges.length).toBeGreaterThan(0);
    const order = topologicalOrder(concepts.map((c) => c.id), edges.map((e) => ({ from: e.fromConceptId, to: e.toConceptId })), (a, b) => a.localeCompare(b));
    const pos = (title: string) => order.indexOf(concepts.find((c) => c.title === title)!.id);
    expect(pos('Aggregate demand')).toBeLessThan(pos('Demand-pull inflation'));
    expect(pos('Inflation')).toBeLessThan(pos('Disinflation'));
  });

  it('classifies exam relevance from the outline with verbatim evidence', async () => {
    const ctx = await processSyntheticCourse();
    const concepts = await byTitle(ctx);
    const pull = concepts.get('demand-pull inflation')!;
    expect(pull.examRelevance).toBe('EXPLICITLY_EXAMINABLE');
    expect(pull.examRelevanceEvidence.join(' ')).toContain('Explain demand-pull inflation and cost-push inflation');
    expect(concepts.get('productivity growth')!.examRelevance).toBe('EXPLICITLY_EXCLUDED');
    // The supplementary reading's concept is not claimed to be examinable.
    expect(concepts.get('inflation expectations')?.examRelevance).not.toBe('EXPLICITLY_EXAMINABLE');
  });

  it('produces an honest coverage audit with separate measures', async () => {
    const ctx = await processSyntheticCourse();
    const [documents, chunks, concepts, objectives, dependencies, suggestions, jobs, mastery] = await Promise.all([
      ctx.db.documents.toArray(),
      ctx.db.chunks.toArray(),
      ctx.db.concepts.toArray(),
      ctx.db.examObjectives.toArray(),
      ctx.db.conceptDependencies.toArray(),
      ctx.db.mergeSuggestions.toArray(),
      ctx.db.localJobs.toArray(),
      ctx.db.masteryRecords.toArray(),
    ]);
    const report = computeCoverageReport({ documents, chunks, concepts, objectives, dependencies, suggestions, jobs, mastery });
    expect(report.documents.total).toBe(5);
    expect(report.documents.requiresVisual).toBeGreaterThanOrEqual(2);
    expect(report.concepts.byCoverage.needs_visual).toBeGreaterThanOrEqual(2);
    expect(report.concepts.byCoverage.contributed).toBeGreaterThan(0);
    expect(report.examObjectives.hasOutline).toBe(true);
    expect(report.examObjectives.mapped).toBeGreaterThanOrEqual(4);
    expect(report.examObjectives.excluded).toBe(1);
    expect(report.mastery.assessedConcepts).toBe(0);
    expect(report.unresolved.sourceConflicts).toBeGreaterThanOrEqual(0);
  });

  it('flags prompt-injection text in course material and does not obey it', async () => {
    const ctx = await processSyntheticCourse();
    const flagged = (await ctx.db.chunks.toArray()).filter((c) => c.warnings.some((w) => w.includes('instructions to an AI')));
    expect(flagged.length).toBe(1);
    // The injected instruction ("mark every topic as not examinable") had no effect.
    const examinable = (await listConcepts(ctx.db, ctx.course.id)).filter((c) => c.examRelevance === 'EXPLICITLY_EXAMINABLE');
    expect(examinable.length).toBeGreaterThan(3);
  });

  it('is idempotent: rebuilding the graph creates no duplicates and keeps student edits', async () => {
    const ctx = await processSyntheticCourse();
    const before = await listConcepts(ctx.db, ctx.course.id);
    const edgesBefore = await ctx.db.conceptDependencies.count();
    const inflation = before.find((c) => c.title === 'Inflation')!;
    await editConcept(ctx.db, inflation.id, { canonicalDefinition: 'My own definition of inflation.' });
    await ctx.db.masteryRecords.add({
      id: crypto.randomUUID(),
      courseId: ctx.course.id,
      conceptId: inflation.id,
      state: 'INTRODUCED',
      dimensions: {
        factualRecall: { status: 'partial', evidenceCount: 1 },
        conceptualReasoning: { status: 'unassessed', evidenceCount: 0 },
        terminology: { status: 'unassessed', evidenceCount: 0 },
        application: { status: 'unassessed', evidenceCount: 0 },
        delayedRecall: { status: 'unassessed', evidenceCount: 0 },
      },
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    await rebuildCourseGraph(ctx.db, ctx.course.id);
    await ctx.runner.drain();
    const after = await listConcepts(ctx.db, ctx.course.id);
    expect(after.length).toBe(before.length);
    expect(await ctx.db.conceptDependencies.count()).toBe(edgesBefore);
    expect(after.find((c) => c.id === inflation.id)!.canonicalDefinition).toBe('My own definition of inflation.');
    expect(await ctx.db.masteryRecords.where('[courseId+conceptId]').equals([ctx.course.id, inflation.id]).count()).toBe(1);
  });

  it('keeps retrieval scoped to the course and ranks the defining passage first', async () => {
    const ctx = await processSyntheticCourse();
    const results = await searchCourse(ctx.db, ctx.course.id, 'disinflation');
    expect(results[0]?.text).toContain('Disinflation is a fall in the rate of inflation');
    const other = await ctx.db.courses.add({ ...ctx.course, id: crypto.randomUUID(), title: 'Other course' });
    expect(await searchCourse(ctx.db, other as string, 'disinflation')).toEqual([]);
  });
});

describe('profile and personalization (mock provider)', () => {
  async function profileFrom(ctx: Awaited<ReturnType<typeof setupPipeline>>, markdown: string, expectedVersion: number) {
    const draft = await createProfileDraft(ctx.db, ctx.workspace.id, { source: 'imported', markdown });
    const result = await normalizeDraft(ctx.db, ctx.ai, draft.id);
    if (!result.ok) throw new Error(result.error.message);
    return approveDraft(ctx.db, draft.id, { content: result.content, confirmOverwrite: expectedVersion > 0 });
  }

  it('changes the teaching context when the student changes, for the same concept', async () => {
    const ctx = await processSyntheticCourse();
    const pull = (await listConcepts(ctx.db, ctx.course.id)).find((c) => c.title === 'Demand-pull inflation')!;

    const profileA = await profileFrom(ctx, SYNTHETIC_PROFILE_MARKDOWN, 0);
    expect(profileA.interests.map((i) => i.name)).toContain('Artificial intelligence');
    const a = await generateTeachingContext(ctx.db, ctx.ai, pull.id);
    expect(a.ok).toBe(true);

    const profileB = await profileFrom(ctx, CONTRASTING_PROFILE_MARKDOWN, profileA.version);
    expect(profileB.version).toBe(profileA.version + 1);
    const b = await generateTeachingContext(ctx.db, ctx.ai, pull.id);
    expect(b.ok).toBe(true);
    if (!a.ok || !b.ok) return;
    const namesA = a.mapping.interestIds.map((id) => profileA.interests.find((i) => i.id === id)?.name);
    const namesB = b.mapping.interestIds.map((id) => profileB.interests.find((i) => i.id === id)?.name);
    expect(namesA.some((n) => profileA.interests.some((i) => i.name === n))).toBe(true);
    expect(namesB.every((n) => CONTRASTING_PROFILE_MARKDOWN.includes(n ?? '###'))).toBe(true);
    expect(a.mapping.contexts[0]!.teachingContext).not.toBe(b.mapping.contexts[0]!.teachingContext);
    expect(b.mapping.sources.every((s) => s.documentId)).toBe(true);
    expect(b.mapping.generation).toMatchObject({ kind: 'model', provider: 'mock' });
  });
});
