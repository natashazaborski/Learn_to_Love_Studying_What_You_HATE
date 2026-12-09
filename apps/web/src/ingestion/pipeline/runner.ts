import type { LocalJob, PipelineStage } from '@study-coach/core';
import { DEFAULT_LEASE_MS, claimNextJob, enqueueJob, jobError, updateLeasedJob } from '../../db';
import { newId, nowIso } from '../../lib/crypto';
import { runDocumentJob } from './document-job';
import { runGraphJob } from './graph-job';
import type { JobContext, PipelineDeps, StageOutcome } from './types';

const CHANNEL = 'study-coach-jobs';
const LOCK = 'study-coach-job-runner';

/** Exponential backoff with full jitter: 5 s, 10 s, 20 s … capped at 5 minutes. */
export function backoffMs(attempt: number, random: () => number = Math.random): number {
  const cap = Math.min(300_000, 5_000 * 2 ** Math.max(0, attempt - 1));
  return Math.round(cap / 2 + random() * (cap / 2));
}

/** Tells other tabs (and this one) that new work exists. */
export function announceJobs(): void {
  if (typeof BroadcastChannel === 'undefined') return;
  const channel = new BroadcastChannel(CHANNEL);
  channel.postMessage('wake');
  channel.close();
}

export interface RunnerOptions {
  /** Unique per tab; used as the lease owner. */
  owner?: string;
  leaseMs?: number;
  onChange?: () => void;
  random?: () => number;
}

/**
 * Runs persistent local jobs. Only one tab runs jobs at a time (Web Locks when
 * available, plus per-job leases as a second line of defence). Processing
 * happens only while the app is open; it resumes from the last checkpoint when
 * the student returns — there is no background processing after the browser closes.
 */
export class JobRunner {
  readonly owner: string;
  private readonly leaseMs: number;
  private running = false;
  private wakeResolver: (() => void) | null = null;
  private channel: BroadcastChannel | null = null;
  private readonly controllers = new Map<string, AbortController>();

  constructor(
    private readonly deps: PipelineDeps,
    private readonly options: RunnerOptions = {},
  ) {
    this.owner = options.owner ?? `tab-${newId()}`;
    this.leaseMs = options.leaseMs ?? DEFAULT_LEASE_MS;
  }

  /** Claims and processes one job. Returns false when nothing is runnable. */
  async runOnce(now: Date = new Date()): Promise<boolean> {
    const job = await claimNextJob(this.deps.db, this.owner, now, this.leaseMs);
    if (!job) return false;
    await this.process(job);
    this.options.onChange?.();
    return true;
  }

  /** Processes runnable jobs until none remain (used by tests and the "process now" path). */
  async drain(maxJobs = 100): Promise<number> {
    let count = 0;
    while (count < maxJobs && (await this.runOnce())) count += 1;
    return count;
  }

  /** Aborts the in-flight request of a job (the job itself is marked cancelled at its next checkpoint). */
  abort(jobId: string): void {
    this.controllers.get(jobId)?.abort();
  }

  private async process(initial: LocalJob): Promise<void> {
    const { db } = this.deps;
    const controller = new AbortController();
    this.controllers.set(initial.id, controller);
    let attempts = initial.attempts;
    const ctx: JobContext = {
      job: initial,
      deps: this.deps,
      signal: controller.signal,
      checkpoint: async (stage: PipelineStage, progress) => {
        const current = await db.localJobs.get(initial.id);
        if (!current || current.cancelRequested || current.leaseOwner !== this.owner) {
          controller.abort();
          return false;
        }
        const updated = await updateLeasedJob(db, initial.id, this.owner, { stage, ...(progress ? { progress } : {}), attempts }, this.leaseMs);
        if (!updated) {
          controller.abort();
          return false;
        }
        ctx.job = updated;
        this.options.onChange?.();
        return true;
      },
      progressMade: () => {
        attempts = 0;
      },
    };

    let outcome: StageOutcome;
    try {
      outcome = initial.type === 'document.process' ? await runDocumentJob(ctx) : await runGraphJob(ctx);
    } catch (error) {
      // Unexpected local failure (bug, storage error): retry with backoff, never lose stored work.
      outcome = { kind: 'retry', code: 'INTERNAL', message: error instanceof Error ? error.message : 'Unexpected processing error' };
    } finally {
      this.controllers.delete(initial.id);
    }

    const latest = await db.localJobs.get(initial.id);
    if (latest?.cancelRequested && outcome.kind !== 'done') outcome = { kind: 'cancelled' };
    await this.finish(ctx.job, outcome, attempts);
  }

  private async finish(job: LocalJob, outcome: StageOutcome, attempts: number): Promise<void> {
    const { db } = this.deps;
    const random = this.options.random ?? Math.random;
    switch (outcome.kind) {
      case 'done':
        await updateLeasedJob(db, job.id, this.owner, { status: 'succeeded', stage: 'COMPLETE', attempts: 0, clear: ['lastError', 'notBefore', 'waitingReason'] });
        if (job.type === 'document.process' && job.courseId) {
          // A finished document means the course graph must be (re)built.
          await enqueueJob(db, { type: 'course.build_graph', courseId: job.courseId, idempotencyKey: `graph:${job.courseId}`, requeueIfFinished: true, restart: true });
          announceJobs();
        }
        return;
      case 'cancelled':
        await updateLeasedJob(db, job.id, this.owner, { status: 'cancelled', clear: ['notBefore', 'waitingReason'] });
        if (job.documentId) await db.documents.update(job.documentId, { status: 'cancelled', updatedAt: nowIso() });
        return;
      case 'wait':
        await updateLeasedJob(db, job.id, this.owner, {
          status: 'waiting',
          waitingReason: outcome.reason.slice(0, 500),
          ...(outcome.untilMs ? { notBefore: new Date(outcome.untilMs).toISOString() } : {}),
          clear: outcome.untilMs ? [] : ['notBefore'],
        });
        return;
      case 'fail':
        await updateLeasedJob(db, job.id, this.owner, { status: 'failed', lastError: jobError(outcome.code, outcome.message, false), clear: ['notBefore', 'waitingReason'] });
        return;
      case 'retry': {
        const next = attempts + 1;
        if (next >= job.maxAttempts) {
          await updateLeasedJob(db, job.id, this.owner, { status: 'failed', attempts: next, lastError: jobError(outcome.code, outcome.message, true), clear: ['notBefore', 'waitingReason'] });
          return;
        }
        const delay = outcome.retryAfterMs ?? backoffMs(next, random);
        await updateLeasedJob(db, job.id, this.owner, {
          status: 'waiting',
          attempts: next,
          lastError: jobError(outcome.code, outcome.message, true),
          notBefore: new Date(Date.now() + delay).toISOString(),
          waitingReason: `Retrying after: ${outcome.message}`.slice(0, 500),
        });
        return;
      }
    }
  }

  /** Starts the background loop for this tab. */
  start(): void {
    if (this.running) return;
    this.running = true;
    if (typeof BroadcastChannel !== 'undefined') {
      this.channel = new BroadcastChannel(CHANNEL);
      this.channel.onmessage = () => this.wake();
    }
    const locks = typeof navigator !== 'undefined' ? (navigator as Navigator & { locks?: LockManager }).locks : undefined;
    if (locks) void locks.request(LOCK, () => this.loop());
    else void this.loop();
  }

  stop(): void {
    this.running = false;
    for (const controller of this.controllers.values()) controller.abort();
    this.channel?.close();
    this.channel = null;
    this.wake();
  }

  wake(): void {
    this.wakeResolver?.();
  }

  private async loop(): Promise<void> {
    while (this.running) {
      let worked: boolean;
      try {
        worked = await this.runOnce();
      } catch {
        worked = false;
      }
      if (worked) continue;
      const delay = await this.nextWakeDelay();
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, delay);
        this.wakeResolver = () => {
          clearTimeout(timer);
          resolve();
        };
      });
      this.wakeResolver = null;
    }
  }

  private async nextWakeDelay(): Promise<number> {
    const waiting = await this.deps.db.localJobs.where('status').anyOf('waiting', 'running').toArray();
    const now = Date.now();
    let next = 15_000;
    for (const job of waiting) {
      const at = job.status === 'waiting' ? job.notBefore : job.leaseExpiresAt;
      if (at) next = Math.min(next, Math.max(250, Date.parse(at) - now));
    }
    return next;
  }
}
