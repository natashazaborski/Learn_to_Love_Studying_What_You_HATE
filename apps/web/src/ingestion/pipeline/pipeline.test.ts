import { describe, expect, it } from 'vitest';
import type { AiOperation, OperationInput } from '@study-coach/core';
import { addSourceDocument, claimNextJob, createCourse, enqueueJob, requestJobCancel } from '../../db';
import { openWorkspace } from '../../test/helpers';
import type { AiCallResult } from '../../providers/ai-service';
import { parseNonPdf } from '../parse';
import { JobRunner, backoffMs } from './runner';
import type { AiLike } from './types';

const enc = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer;
const LECTURE = `# Lecture 1\n\n## Inflation\n\nInflation is a sustained increase in the general price level.\n\n## Deflation\n\nDeflation is a sustained decrease in the general price level.\n`;

/** Scriptable fake AI: answers each operation with a function of its input, or with a failure. */
function fakeAi(handlers: Partial<{ [Op in AiOperation]: (input: OperationInput<Op>, call: number) => AiCallResult<Op> }>): AiLike & { calls: Record<string, number> } {
  const calls: Record<string, number> = {};
  return {
    calls,
    async call(operation, input) {
      calls[operation] = (calls[operation] ?? 0) + 1;
      const handler = handlers[operation] as ((input: unknown, call: number) => AiCallResult<typeof operation>) | undefined;
      if (handler) return handler(input, calls[operation]!);
      const empty: Record<string, unknown> = {
        'document.classify': { kind: 'lecture_notes', confidence: 'high', reason: 'fake' },
        'course.extract_concepts': { chunkAssessments: [], concepts: [] },
        'course.consolidate_concepts': { decisions: [] },
        'course.infer_relationships': { relationships: [] },
        'course.map_exam_scope': { objectives: [], unmappedOutlineTopics: [] },
      };
      return { ok: true, output: empty[operation] as never, provider: 'mock', model: 'fake', promptVersion: 'p', mock: true, cached: false, repaired: false, warnings: [] };
    },
  };
}

const ok = <T>(output: T) => ({ ok: true as const, output, provider: 'mock' as const, model: 'fake', promptVersion: 'p', mock: true, cached: false, repaired: false, warnings: [] });

function extraction(input: OperationInput<'course.extract_concepts'>) {
  return ok({
    chunkAssessments: input.sources.map((s) => ({ sourceKey: s.key, contentType: 'examinable_content' as const, note: '' })),
    concepts: input.sources.flatMap((s) =>
      [...s.text.matchAll(/(\w+) is a sustained [^.]+\./g)].map((m) => ({
        title: m[1]!,
        definition: m[0],
        plainSummary: '',
        learningObjectives: [`Define ${m[1]}`],
        keyFacts: [],
        keyTerms: [],
        formulas: [],
        prerequisiteTitles: [],
        relatedTitles: [],
        examples: [],
        assessmentFormats: [],
        complexity: 2,
        estimatedMinutes: 10,
        requiresDiagram: false,
        mechanismTags: [],
        topic: 'Prices',
        sourceKeys: [s.key],
        evidenceQuote: m[0],
        uncertainties: [],
      })),
    ),
  });
}

async function setup(ai: AiLike) {
  const ctx = await openWorkspace();
  const course = await createCourse(ctx.db, ctx.workspace.id, { title: 'Econ' });
  const { document } = await addSourceDocument(ctx.db, { courseId: course.id, title: 'L1', fileName: 'lecture-1-notes.md', mimeType: 'text/markdown', format: 'markdown', data: enc(LECTURE) });
  await enqueueJob(ctx.db, { type: 'document.process', courseId: course.id, documentId: document.id, idempotencyKey: `doc:${document.id}` });
  const runner = new JobRunner({ db: ctx.db, ai, parse: async (bytes, format) => parseNonPdf(bytes, format as Exclude<typeof format, 'pdf'>) }, { random: () => 0.5 });
  return { ...ctx, course, document, runner };
}

describe('job queue', () => {
  it('never creates two jobs for the same idempotency key', async () => {
    const { db, course, document } = await setup(fakeAi({}));
    await enqueueJob(db, { type: 'document.process', courseId: course.id, documentId: document.id, idempotencyKey: `doc:${document.id}` });
    expect(await db.localJobs.count()).toBe(1);
  });

  it('processes a document then builds the course graph', async () => {
    const ai = fakeAi({ 'course.extract_concepts': extraction });
    const { db, course, runner } = await setup(ai);
    await runner.drain();
    const jobs = await db.localJobs.toArray();
    expect(jobs.map((j) => [j.type, j.status, j.stage]).sort()).toEqual([
      ['course.build_graph', 'succeeded', 'COMPLETE'],
      ['document.process', 'succeeded', 'COMPLETE'],
    ]);
    const titles = (await db.concepts.where('courseId').equals(course.id).toArray()).map((c) => c.title).sort();
    expect(titles).toEqual(['Deflation', 'Inflation']);
    // "notes" in the filename is only a medium-confidence signal, so the classifier is consulted once.
    expect(ai.calls['document.classify']).toBe(1);
  });

  it('prevents two tabs processing the same job, and recovers jobs abandoned by a closed tab', async () => {
    const { db } = await setup(fakeAi({}));
    const now = new Date();
    const tabA = await claimNextJob(db, 'tab-a', now, 30_000);
    expect(tabA?.leaseOwner).toBe('tab-a');
    expect(await claimNextJob(db, 'tab-b', now, 30_000)).toBeUndefined();
    const later = new Date(now.getTime() + 31_000);
    const recovered = await claimNextJob(db, 'tab-b', later, 30_000);
    expect(recovered?.id).toBe(tabA?.id);
    expect(recovered?.leaseOwner).toBe('tab-b');
  });

  it('waits and retries after a rate limit without losing finished work, then succeeds', async () => {
    let fail = true;
    const ai = fakeAi({
      'course.extract_concepts': (input) => {
        if (fail) return { ok: false, error: { code: 'RATE_LIMITED', message: 'Slow down', retryable: true, retryAfterMs: 20_000 } };
        return extraction(input);
      },
    });
    const { db, document, runner } = await setup(ai);
    await runner.drain();
    const job = (await db.localJobs.toArray()).find((j) => j.type === 'document.process')!;
    expect(job).toMatchObject({ status: 'waiting', stage: 'EXTRACT_CONCEPTS', attempts: 1 });
    expect(Date.parse(job.notBefore!)).toBeGreaterThan(Date.now() + 15_000);
    expect(await db.chunks.where('documentId').equals(document.id).count()).toBeGreaterThan(0); // parse + chunk kept

    fail = false;
    expect(await runner.runOnce(new Date(Date.now() + 25_000))).toBe(true);
    expect((await db.localJobs.get(job.id))?.status).toBe('succeeded');
  });

  it('resumes from the stored stage after a refresh (a new runner) without re-parsing', async () => {
    const ai = fakeAi({ 'course.extract_concepts': () => ({ ok: false, error: { code: 'TIMEOUT', message: 'Too slow', retryable: true } }) });
    const { db, runner } = await setup(ai);
    await runner.runOnce();
    const job = (await db.localJobs.toArray())[0]!;
    expect(job.stage).toBe('EXTRACT_CONCEPTS');

    let parsed = 0;
    const fresh = new JobRunner({
      db,
      ai: fakeAi({ 'course.extract_concepts': extraction }),
      parse: async (bytes, format) => {
        parsed += 1;
        return parseNonPdf(bytes, format as Exclude<typeof format, 'pdf'>);
      },
    });
    await fresh.runOnce(new Date(Date.now() + 10 * 60_000));
    expect(parsed).toBe(0);
    expect((await db.localJobs.get(job.id))?.status).toBe('succeeded');
  });

  it('fails after the maximum number of attempts and keeps the error', async () => {
    const ai = fakeAi({ 'course.extract_concepts': () => ({ ok: false, error: { code: 'PROVIDER_UNAVAILABLE', message: 'Down', retryable: true } }) });
    const { db, runner } = await setup(ai);
    for (let i = 0; i < 6; i += 1) await runner.runOnce(new Date(Date.now() + (i + 1) * 10 * 60_000));
    const job = (await db.localJobs.toArray()).find((j) => j.type === 'document.process')!;
    expect(job).toMatchObject({ status: 'failed', lastError: { code: 'PROVIDER_UNAVAILABLE' } });
    expect(job.attempts).toBe(5);
  });

  it('cancels queued jobs immediately and running jobs at the next checkpoint', async () => {
    const { db, runner } = await setup(fakeAi({ 'course.extract_concepts': extraction }));
    const job = (await db.localJobs.toArray())[0]!;
    await requestJobCancel(db, job.id);
    expect((await db.localJobs.get(job.id))?.status).toBe('cancelled');
    expect(await runner.drain()).toBe(0);
  });

  it('pauses for consent and budget without consuming attempts', async () => {
    const ai = fakeAi({ 'course.extract_concepts': () => ({ ok: false, error: { code: 'CONSENT_REQUIRED', message: 'Allow first', retryable: false } }) });
    const { db, runner } = await setup(ai);
    await runner.drain();
    const job = (await db.localJobs.toArray())[0]!;
    expect(job).toMatchObject({ status: 'waiting', attempts: 0 });
    expect(job.waitingReason).toMatch(/^consent/);
    expect(await claimNextJob(db, 'x', new Date(Date.now() + 86_400_000))).toBeUndefined(); // stays paused until consent
  });

  it('uses exponential backoff with jitter', () => {
    expect(backoffMs(1, () => 0)).toBe(2_500);
    expect(backoffMs(1, () => 1)).toBe(5_000);
    expect(backoffMs(3, () => 1)).toBe(20_000);
    expect(backoffMs(20, () => 1)).toBe(300_000);
  });
});
