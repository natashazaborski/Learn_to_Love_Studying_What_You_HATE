import { LocalJobSchema, type JobError, type JobType, type LocalJob, type PipelineStage } from '@study-coach/core';
import { newId, nowIso } from '../../lib/crypto';
import type { StudyCoachDB } from '../database';
import { RepositoryError, guard } from '../errors';

export const DEFAULT_LEASE_MS = 30_000;
export const DEFAULT_MAX_ATTEMPTS = 5;

const INITIAL_STAGE: Record<JobType, PipelineStage> = {
  'document.process': 'PARSE',
  'course.build_graph': 'CONSOLIDATE',
};

/** Document jobs run before graph jobs, oldest first. */
const TYPE_ORDER: Record<JobType, number> = { 'document.process': 0, 'course.build_graph': 1 };

export interface EnqueueInput {
  type: JobType;
  courseId: string;
  documentId?: string;
  /** Unique key; enqueueing the same key again never creates a second job. */
  idempotencyKey: string;
  /** Re-queue a finished job (e.g. new documents require rebuilding the graph). */
  requeueIfFinished?: boolean;
  /** Restart from the first stage instead of resuming from the stored stage. */
  restart?: boolean;
}

export function enqueueJob(db: StudyCoachDB, input: EnqueueInput): Promise<LocalJob> {
  return guard(() =>
    db.transaction('rw', db.localJobs, async () => {
      const at = nowIso();
      const existing = await db.localJobs.where('idempotencyKey').equals(input.idempotencyKey).first();
      if (existing) {
        const finished = existing.status === 'succeeded' || existing.status === 'failed' || existing.status === 'cancelled';
        if (!finished || !input.requeueIfFinished) return existing;
        const { lastError: _e, notBefore: _n, waitingReason: _w, leaseOwner: _o, leaseExpiresAt: _x, ...rest } = existing;
        const requeued = LocalJobSchema.parse({
          ...rest,
          status: 'queued',
          stage: input.restart || existing.status === 'succeeded' ? INITIAL_STAGE[existing.type] : existing.stage,
          attempts: 0,
          cancelRequested: false,
          updatedAt: at,
        });
        await db.localJobs.put(requeued);
        return requeued;
      }
      const job = LocalJobSchema.parse({
        id: newId(),
        type: input.type,
        courseId: input.courseId,
        ...(input.documentId ? { documentId: input.documentId } : {}),
        stage: INITIAL_STAGE[input.type],
        status: 'queued',
        progress: { completed: 0, total: 0 },
        attempts: 0,
        maxAttempts: DEFAULT_MAX_ATTEMPTS,
        cancelRequested: false,
        idempotencyKey: input.idempotencyKey,
        createdAt: at,
        updatedAt: at,
      });
      await db.localJobs.add(job);
      return job;
    }),
  );
}

/**
 * Atomically claims the next runnable job for `owner`: queued jobs, waiting
 * jobs whose `notBefore` has passed, and running jobs whose lease expired
 * (abandoned by a closed tab). The lease prevents two tabs processing one job.
 */
export function claimNextJob(db: StudyCoachDB, owner: string, now: Date = new Date(), leaseMs = DEFAULT_LEASE_MS): Promise<LocalJob | undefined> {
  return guard(() =>
    db.transaction('rw', db.localJobs, async () => {
      const nowIsoValue = now.toISOString();
      const candidates = await db.localJobs
        .where('status')
        .anyOf('queued', 'waiting', 'running')
        .filter((job) => {
          if (job.status === 'queued') return true;
          if (job.status === 'waiting') return !job.notBefore || job.notBefore <= nowIsoValue ? !job.waitingReason?.startsWith('consent') : false;
          return !job.leaseExpiresAt || job.leaseExpiresAt <= nowIsoValue;
        })
        .toArray();
      candidates.sort((a, b) => TYPE_ORDER[a.type] - TYPE_ORDER[b.type] || a.createdAt.localeCompare(b.createdAt));
      const next = candidates[0];
      if (!next) return undefined;
      const claimed = LocalJobSchema.parse({
        ...next,
        status: 'running',
        leaseOwner: owner,
        leaseExpiresAt: new Date(now.getTime() + leaseMs).toISOString(),
        updatedAt: nowIsoValue,
      });
      await db.localJobs.put(claimed);
      return claimed;
    }),
  );
}

/** Applies a change only if `owner` still holds the lease. Returns the updated job or undefined if the lease was lost. */
export function updateLeasedJob(
  db: StudyCoachDB,
  jobId: string,
  owner: string,
  patch: Partial<Omit<LocalJob, 'id' | 'type' | 'idempotencyKey' | 'createdAt'>> & { clear?: Array<'lastError' | 'notBefore' | 'waitingReason' | 'leaseOwner' | 'leaseExpiresAt'> },
  leaseMs = DEFAULT_LEASE_MS,
): Promise<LocalJob | undefined> {
  return guard(() =>
    db.transaction('rw', db.localJobs, async () => {
      const job = await db.localJobs.get(jobId);
      if (!job || job.leaseOwner !== owner || job.status !== 'running') return undefined;
      const { clear, ...rest } = patch;
      const next: Record<string, unknown> = { ...job, ...rest, updatedAt: nowIso() };
      if (next.status === 'running') next.leaseExpiresAt = new Date(Date.now() + leaseMs).toISOString();
      for (const key of clear ?? []) delete next[key];
      if (next.status !== 'running') {
        delete next.leaseOwner;
        delete next.leaseExpiresAt;
      }
      const updated = LocalJobSchema.parse(next);
      await db.localJobs.put(updated);
      return updated;
    }),
  );
}

export function requestJobCancel(db: StudyCoachDB, jobId: string): Promise<void> {
  return guard(() =>
    db.transaction('rw', db.localJobs, async () => {
      const job = await db.localJobs.get(jobId);
      if (!job) throw new RepositoryError('NOT_FOUND', 'Job not found.');
      if (job.status === 'succeeded' || job.status === 'failed' || job.status === 'cancelled') return;
      // Jobs that are not currently running are cancelled immediately; a running job stops at the next safe point.
      const next = job.status === 'running' ? { ...job, cancelRequested: true } : { ...job, cancelRequested: true, status: 'cancelled' as const };
      await db.localJobs.put(LocalJobSchema.parse({ ...next, updatedAt: nowIso() }));
    }),
  );
}

/** Wake jobs paused for consent once the student has given it. */
export function releaseConsentWaits(db: StudyCoachDB): Promise<number> {
  return guard(() =>
    db.localJobs
      .where('status')
      .equals('waiting')
      .filter((j) => Boolean(j.waitingReason?.startsWith('consent')))
      .modify((job) => {
        job.status = 'queued';
        delete job.waitingReason;
        job.updatedAt = nowIso();
      }),
  );
}

export function listJobs(db: StudyCoachDB, courseId: string): Promise<LocalJob[]> {
  return guard(() => db.localJobs.where('courseId').equals(courseId).toArray());
}

export const jobError = (code: string, message: string, retryable: boolean): JobError => ({ code, message: message.slice(0, 500), retryable });
