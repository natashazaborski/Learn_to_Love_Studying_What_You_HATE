import { AiCacheEntrySchema, ModelUsageSchema, type AiCacheEntry, type ModelUsage, type ProviderId, type TokenUsage } from '@study-coach/core';
import { newId, nowIso } from '../../lib/crypto';
import type { StudyCoachDB } from '../database';
import { guard } from '../errors';

export type UsageOutcome = 'success' | 'failed' | 'rate_limited' | 'cached';

export interface UsageEvent {
  provider: ProviderId;
  model: string;
  operation: string;
  outcome: UsageOutcome;
  usage?: TokenUsage;
  durationMs?: number;
  repaired?: boolean;
}

/** Local calendar day (YYYY-MM-DD) used for daily budgets. */
export function localDay(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Records one request outcome in the per-day aggregate. Stores counts only, never content. */
export function recordUsage(db: StudyCoachDB, event: UsageEvent, now: Date = new Date()): Promise<ModelUsage> {
  return guard(() =>
    db.transaction('rw', db.modelUsage, async () => {
      const day = localDay(now);
      const existing = await db.modelUsage
        .where('[provider+model+day+operation]')
        .equals([event.provider, event.model, day, event.operation])
        .first();
      const base: ModelUsage = existing ?? {
        id: newId(),
        provider: event.provider,
        model: event.model,
        day,
        operation: event.operation,
        requests: 0,
        failedRequests: 0,
        rateLimitErrors: 0,
        cachedResults: 0,
        repairs: 0,
        promptTokens: 0,
        completionTokens: 0,
        totalTokens: 0,
        totalDurationMs: 0,
        updatedAt: nowIso(),
      };
      const isRequest = event.outcome !== 'cached';
      const next = ModelUsageSchema.parse({
        ...base,
        requests: base.requests + (isRequest ? 1 : 0),
        failedRequests: base.failedRequests + (event.outcome === 'failed' || event.outcome === 'rate_limited' ? 1 : 0),
        rateLimitErrors: base.rateLimitErrors + (event.outcome === 'rate_limited' ? 1 : 0),
        cachedResults: base.cachedResults + (event.outcome === 'cached' ? 1 : 0),
        repairs: base.repairs + (event.repaired ? 1 : 0),
        promptTokens: base.promptTokens + (isRequest ? (event.usage?.promptTokens ?? 0) : 0),
        completionTokens: base.completionTokens + (isRequest ? (event.usage?.completionTokens ?? 0) : 0),
        totalTokens: base.totalTokens + (isRequest ? (event.usage?.totalTokens ?? 0) : 0),
        totalDurationMs: base.totalDurationMs + (event.durationMs ?? 0),
        updatedAt: nowIso(),
      });
      await db.modelUsage.put(next);
      return next;
    }),
  );
}

export interface UsageSummary {
  day: string;
  requests: number;
  failedRequests: number;
  rateLimitErrors: number;
  cachedResults: number;
  repairs: number;
  totalTokens: number;
  byModel: Array<{ provider: ProviderId; model: string; requests: number; totalTokens: number }>;
  byOperation: Array<{ operation: string; requests: number; totalTokens: number; cachedResults: number }>;
}

export async function summarizeUsage(db: StudyCoachDB, day: string = localDay(), options: { includeMock?: boolean } = {}): Promise<UsageSummary> {
  const rows = (await guard(() => db.modelUsage.where('day').equals(day).toArray())).filter((r) => options.includeMock || r.provider !== 'mock');
  const byModel = new Map<string, UsageSummary['byModel'][number]>();
  const byOperation = new Map<string, UsageSummary['byOperation'][number]>();
  const summary: UsageSummary = { day, requests: 0, failedRequests: 0, rateLimitErrors: 0, cachedResults: 0, repairs: 0, totalTokens: 0, byModel: [], byOperation: [] };
  for (const row of rows) {
    summary.requests += row.requests;
    summary.failedRequests += row.failedRequests;
    summary.rateLimitErrors += row.rateLimitErrors;
    summary.cachedResults += row.cachedResults;
    summary.repairs += row.repairs;
    summary.totalTokens += row.totalTokens;
    const m = byModel.get(`${row.provider}|${row.model}`) ?? { provider: row.provider, model: row.model, requests: 0, totalTokens: 0 };
    m.requests += row.requests;
    m.totalTokens += row.totalTokens;
    byModel.set(`${row.provider}|${row.model}`, m);
    const o = byOperation.get(row.operation) ?? { operation: row.operation, requests: 0, totalTokens: 0, cachedResults: 0 };
    o.requests += row.requests;
    o.totalTokens += row.totalTokens;
    o.cachedResults += row.cachedResults;
    byOperation.set(row.operation, o);
  }
  summary.byModel = [...byModel.values()];
  summary.byOperation = [...byOperation.values()].sort((a, b) => b.totalTokens - a.totalTokens);
  return summary;
}

// ------------------------------------------------------------------ cache

export function getCachedResult(db: StudyCoachDB, key: string): Promise<AiCacheEntry | undefined> {
  return guard(() => db.aiCache.get(key));
}

export function putCachedResult(db: StudyCoachDB, entry: Omit<AiCacheEntry, 'createdAt'>): Promise<void> {
  return guard(async () => {
    await db.aiCache.put(AiCacheEntrySchema.parse({ ...entry, createdAt: nowIso() }));
  });
}

export function clearAiCache(db: StudyCoachDB): Promise<void> {
  return guard(() => db.aiCache.clear());
}
