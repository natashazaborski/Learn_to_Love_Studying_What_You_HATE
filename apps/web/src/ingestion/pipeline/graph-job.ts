import { PIPELINE_STAGES, type PipelineStage } from '@study-coach/core';
import { nowIso } from '../../lib/crypto';
import { assignCandidates, resolveAmbiguousPairs } from '../../learning/knowledge-graph/consolidate';
import { buildRelationships } from '../../learning/knowledge-graph/relationships';
import { classifyRelevance, mapExamScope } from '../../learning/knowledge-graph/scope';
import type { JobContext, StageOutcome } from './types';

const stageIndex = (stage: PipelineStage) => PIPELINE_STAGES.indexOf(stage);

/**
 * Builds the course knowledge graph: CONSOLIDATE → BUILD_RELATIONSHIPS →
 * MAP_EXAM_SCOPE → AUDIT_COVERAGE → COMPLETE. Runs after document jobs; if
 * documents are still processing it waits instead of building a partial graph.
 */
export async function runGraphJob(ctx: JobContext): Promise<StageOutcome> {
  const { db, ai } = ctx.deps;
  const courseId = ctx.job.courseId;
  if (!courseId) return { kind: 'fail', code: 'INVALID_JOB', message: 'Job has no course.' };
  if (!(await db.courses.get(courseId))) return { kind: 'fail', code: 'NOT_FOUND', message: 'The course was deleted.' };

  const documentJobsPending = await db.localJobs
    .where('courseId')
    .equals(courseId)
    .filter((j) => j.type === 'document.process' && (j.status === 'queued' || j.status === 'running' || (j.status === 'waiting' && !j.waitingReason?.startsWith('consent'))))
    .count();
  if (documentJobsPending > 0) return { kind: 'wait', reason: 'Waiting for documents to finish processing', untilMs: Date.now() + 3_000 };

  if (stageIndex(ctx.job.stage) <= stageIndex('CONSOLIDATE')) {
    await assignCandidates(db, courseId);
    const outcome = await resolveAmbiguousPairs(db, ai, courseId, ctx.signal);
    if (outcome) return outcome;
    ctx.progressMade();
    if (!(await ctx.checkpoint('BUILD_RELATIONSHIPS'))) return { kind: 'cancelled' };
  }

  if (stageIndex(ctx.job.stage) <= stageIndex('BUILD_RELATIONSHIPS')) {
    const outcome = await buildRelationships(db, ai, courseId, ctx.signal);
    if (outcome) return outcome;
    ctx.progressMade();
    if (!(await ctx.checkpoint('MAP_EXAM_SCOPE'))) return { kind: 'cancelled' };
  }

  if (stageIndex(ctx.job.stage) <= stageIndex('MAP_EXAM_SCOPE')) {
    const outcome = await mapExamScope(db, ai, courseId, ctx.signal);
    if (outcome) return outcome;
    ctx.progressMade();
    if (!(await ctx.checkpoint('AUDIT_COVERAGE'))) return { kind: 'cancelled' };
  }

  if (stageIndex(ctx.job.stage) <= stageIndex('AUDIT_COVERAGE')) {
    // Relevance depends on relationships, so recompute after any edits since the last run.
    await classifyRelevance(db, courseId);
    // Chunks whose extraction failed permanently are recorded as such.
    await db.chunks
      .where('courseId')
      .equals(courseId)
      .filter((c) => c.status === 'failed' && c.coverage !== 'failed')
      .modify({ coverage: 'failed', updatedAt: nowIso() });
  }
  await ctx.checkpoint('COMPLETE');
  return { kind: 'done' };
}
