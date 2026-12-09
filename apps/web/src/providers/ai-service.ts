import {
  AI_CONTRACT_VERSION,
  canonicalJson,
  estimateTokens,
  type AiOperation,
  type GatewayHealth,
  type MockSimulation,
  type OperationInput,
  type OperationOutput,
  type ProviderId,
  type RateLimitSnapshot,
  type TokenUsage,
} from '@study-coach/core';
import { getCachedResult, putCachedResult, recordUsage, summarizeUsage, type StudyCoachDB } from '../db';
import { sha256Hex } from '../lib/crypto';
import { callAiOperation, fetchGatewayHealth, type ClientError, type ClientOptions } from './gateway-client';

/** Typical output budget per operation (mirrors the gateway), used to estimate request size before sending. */
const OUTPUT_BUDGET: Record<AiOperation, number> = {
  'diagnostic.ping': 1_500,
  'profile.normalize': 2_200,
  'document.classify': 400,
  'course.extract_concepts': 2_300,
  'course.consolidate_concepts': 1_500,
  'course.infer_relationships': 2_400,
  'course.map_exam_scope': 2_500,
  'personalization.generate_context': 2_000,
};
const SYSTEM_PROMPT_TOKENS = 700;

export interface AiCallSuccess<Op extends AiOperation> {
  ok: true;
  output: OperationOutput<Op>;
  provider: ProviderId;
  model: string;
  promptVersion: string;
  mock: boolean;
  /** True when served from the local cache (no request was made). */
  cached: boolean;
  repaired: boolean;
  usage?: TokenUsage;
  warnings: string[];
}

export type AiCallResult<Op extends AiOperation> = AiCallSuccess<Op> | { ok: false; error: ClientError };

export interface AiCallOptions {
  signal?: AbortSignal;
  /** Mock-mode failure simulation (tests and demos). Never cached. */
  simulate?: MockSimulation;
  /** Set false to bypass the cache (e.g. "regenerate"). Defaults to true. */
  useCache?: boolean;
}

/** Estimated tokens a request will count against the provider's per-minute limit. */
export function estimateCallTokens(operation: AiOperation, input: unknown): number {
  return estimateTokens(canonicalJson(input)) + SYSTEM_PROMPT_TOKENS + OUTPUT_BUDGET[operation];
}

/** Waits for `ms`, resolving false early if the signal aborts. */
function sleep(ms: number, signal?: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve(false);
    const timer = setTimeout(() => resolve(true), ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        resolve(false);
      },
      { once: true },
    );
  });
}

/**
 * Tracks provider rate-limit state per model plus a local requests-per-minute
 * window, and tells callers how long to wait before the next request.
 */
export class RatePacer {
  private readonly snapshots = new Map<string, { snapshot: RateLimitSnapshot; at: number }>();
  private readonly recent: number[] = [];

  constructor(private readonly now: () => number = Date.now) {}

  update(model: string, snapshot: RateLimitSnapshot | undefined): void {
    if (snapshot) this.snapshots.set(model, { snapshot, at: this.now() });
  }

  /** Milliseconds to wait before sending `estimatedTokens` to `model` (0 = go now). */
  waitMs(model: string, estimatedTokens: number, maxRequestsPerMinute: number): number {
    const now = this.now();
    while (this.recent.length > 0 && now - this.recent[0]! >= 60_000) this.recent.shift();
    let wait = this.recent.length >= maxRequestsPerMinute ? this.recent[0]! + 60_000 - now : 0;
    const entry = this.snapshots.get(model);
    if (entry) {
      const elapsed = now - entry.at;
      const { remainingTokens, resetTokensMs, remainingRequests, resetRequestsMs } = entry.snapshot;
      if (remainingTokens !== undefined && resetTokensMs !== undefined && remainingTokens < estimatedTokens) {
        wait = Math.max(wait, resetTokensMs - elapsed);
      }
      if (remainingRequests === 0 && resetRequestsMs !== undefined) wait = Math.max(wait, resetRequestsMs - elapsed);
    }
    return Math.max(0, Math.ceil(wait));
  }

  recordRequest(): void {
    this.recent.push(this.now());
  }
}

/**
 * The single entry point for AI work in the browser. Enforces, in order:
 * consent for live providers, the local cache, the daily token budget,
 * rate-limit-aware pacing, bounded concurrency; then records usage.
 * It never presents cached or mock output as fresh live inference.
 */
export class AiService {
  private healthCache: { value: GatewayHealth; at: number } | null = null;
  private active = 0;
  private readonly waiters: Array<() => void> = [];
  readonly pacer: RatePacer;
  /** Requests made in this browser session (not persisted). */
  readonly session = { requests: 0, cachedResults: 0, failures: 0, tokens: 0 };

  constructor(
    private readonly db: StudyCoachDB,
    private readonly workspaceId: string,
    private readonly client: ClientOptions = {},
    now: () => number = Date.now,
  ) {
    this.pacer = new RatePacer(now);
  }

  async health(force = false): Promise<{ ok: true; health: GatewayHealth } | { ok: false; error: ClientError }> {
    if (!force && this.healthCache && Date.now() - this.healthCache.at < 30_000) return { ok: true, health: this.healthCache.value };
    const result = await fetchGatewayHealth({ ...this.client, timeoutMs: 5_000 });
    if (!result.ok) return { ok: false, error: result.error };
    this.healthCache = { value: result.data, at: Date.now() };
    return { ok: true, health: result.data };
  }

  private async acquire(limit: number, signal?: AbortSignal): Promise<boolean> {
    while (this.active >= limit) {
      if (signal?.aborted) return false;
      await new Promise<void>((resolve) => this.waiters.push(resolve));
    }
    this.active += 1;
    return true;
  }

  private release(): void {
    this.active -= 1;
    this.waiters.shift()?.();
  }

  async call<Op extends AiOperation>(operation: Op, input: OperationInput<Op>, options: AiCallOptions = {}): Promise<AiCallResult<Op>> {
    const healthResult = await this.health();
    if (!healthResult.ok) return { ok: false, error: healthResult.error };
    const { health } = healthResult;
    const routing = health.routing[operation];
    if (!routing) return { ok: false, error: { code: 'UNSUPPORTED_OPERATION', message: 'The gateway does not support this operation.', retryable: false } };
    const settings = await this.db.settings.get(this.workspaceId);

    if (!health.mockMode && !settings?.cloudProcessingAcknowledgedAt) {
      return {
        ok: false,
        error: {
          code: 'CONSENT_REQUIRED',
          message: `Sending course content to ${health.provider} needs your approval first (Settings → AI processing).`,
          retryable: false,
        },
      };
    }

    const cacheKey = await sha256Hex(
      canonicalJson({ operation, provider: health.provider, model: routing.model, promptVersion: routing.promptVersion, schemaVersion: AI_CONTRACT_VERSION, input }),
    );
    const useCache = options.useCache !== false && !options.simulate;
    if (useCache) {
      const hit = await getCachedResult(this.db, cacheKey);
      if (hit && hit.provider === health.provider) {
        this.session.cachedResults += 1;
        await recordUsage(this.db, { provider: health.provider, model: routing.model, operation, outcome: 'cached' }).catch(() => undefined);
        return {
          ok: true,
          output: hit.output as OperationOutput<Op>,
          provider: health.provider,
          model: hit.model,
          promptVersion: hit.promptVersion,
          mock: health.mockMode,
          cached: true,
          repaired: false,
          warnings: [],
        };
      }
    }

    const estimated = estimateCallTokens(operation, input);
    const budget = settings?.aiBudget;
    if (!health.mockMode && budget) {
      const used = (await summarizeUsage(this.db)).totalTokens;
      if (used + estimated > budget.dailyTokenBudget) {
        return {
          ok: false,
          error: {
            code: 'BUDGET_EXCEEDED',
            message: `Today's local AI budget (${budget.dailyTokenBudget.toLocaleString()} tokens) would be exceeded. Processing resumes tomorrow, or raise the budget in Settings.`,
            retryable: true,
          },
        };
      }
    }

    if (!(await this.acquire(budget?.maxConcurrentRequests ?? 1, options.signal))) {
      return { ok: false, error: { code: 'CANCELLED', message: 'The request was cancelled.', retryable: true } };
    }
    try {
      const wait = health.mockMode ? 0 : this.pacer.waitMs(routing.model, estimated, budget?.maxRequestsPerMinute ?? 20);
      if (wait > 0 && !(await sleep(Math.min(wait, 65_000), options.signal))) {
        return { ok: false, error: { code: 'CANCELLED', message: 'The request was cancelled.', retryable: true } };
      }
      this.pacer.recordRequest();
      const started = Date.now();
      const result = await callAiOperation(operation, input, {
        ...this.client,
        ...(options.signal ? { signal: options.signal } : {}),
        ...(options.simulate ? { simulate: options.simulate } : {}),
      });
      this.session.requests += 1;
      if (!result.ok) {
        this.session.failures += 1;
        this.pacer.update(routing.model, result.error.rateLimit);
        if (result.error.code !== 'NETWORK_ERROR' && result.error.code !== 'CANCELLED') {
          await recordUsage(this.db, {
            provider: health.provider,
            model: routing.model,
            operation,
            outcome: result.error.code === 'RATE_LIMITED' ? 'rate_limited' : 'failed',
            ...(result.error.usage ? { usage: result.error.usage } : {}),
            durationMs: Date.now() - started,
          }).catch(() => undefined);
        }
        return { ok: false, error: result.error };
      }
      const { meta, output } = result.data;
      this.pacer.update(meta.model, meta.rateLimit);
      this.session.tokens += meta.usage?.totalTokens ?? 0;
      await recordUsage(this.db, {
        provider: meta.provider,
        model: meta.model,
        operation,
        outcome: 'success',
        ...(meta.usage ? { usage: meta.usage } : {}),
        durationMs: meta.durationMs,
        repaired: meta.repaired,
      }).catch(() => undefined);
      if (useCache) {
        await putCachedResult(this.db, {
          key: cacheKey,
          operation,
          provider: meta.provider,
          model: meta.model,
          promptVersion: meta.promptVersion,
          output,
          ...(meta.usage ? { usage: meta.usage } : {}),
        }).catch(() => undefined);
      }
      return {
        ok: true,
        output,
        provider: meta.provider,
        model: meta.model,
        promptVersion: meta.promptVersion,
        mock: meta.mock,
        cached: false,
        repaired: meta.repaired,
        ...(meta.usage ? { usage: meta.usage } : {}),
        warnings: meta.warnings,
      };
    } finally {
      this.release();
    }
  }
}
