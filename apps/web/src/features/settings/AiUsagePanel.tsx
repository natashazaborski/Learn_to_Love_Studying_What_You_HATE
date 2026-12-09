import { useLiveQuery } from 'dexie-react-hooks';
import { useState, type FormEvent } from 'react';
import { DEFAULT_AI_BUDGET } from '@study-coach/core';
import { Notice } from '../../components/ui';
import { clearAiCache, releaseConsentWaits, summarizeUsage, updateSettings } from '../../db';
import type { GatewayHealthState } from '../../hooks/use-gateway-health';
import { useServices } from '../../hooks/services-context';
import { useWorkspace } from '../../hooks/workspace-context';
import { nowIso } from '../../lib/crypto';

/** Consent, local budgets and observable usage for AI requests. */
export function AiUsagePanel({ gateway }: { gateway: GatewayHealthState }) {
  const { db, workspace } = useWorkspace();
  const { ai, runner } = useServices();
  const settings = useLiveQuery(() => db.settings.get(workspace.id), [db, workspace.id]);
  const usage = useLiveQuery(() => summarizeUsage(db, undefined, { includeMock: true }), [db]);
  const [budget, setBudget] = useState<string | null>(null);
  const [rpm, setRpm] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  if (!settings) return null;
  const live = gateway.status === 'online' && !gateway.health.mockMode;

  async function saveBudget(event: FormEvent) {
    event.preventDefault();
    try {
      await updateSettings(db, workspace.id, {
        aiBudget: {
          ...settings!.aiBudget,
          dailyTokenBudget: Number(budget ?? settings!.aiBudget.dailyTokenBudget),
          maxRequestsPerMinute: Number(rpm ?? settings!.aiBudget.maxRequestsPerMinute),
        },
      });
      setMessage('Budget saved.');
    } catch {
      setMessage('Enter a daily budget of at least 1,000 tokens and 1–120 requests per minute.');
    }
  }

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <h3 className="font-medium">Permission to use the AI provider</h3>
        {settings.cloudProcessingAcknowledgedAt ? (
          <p className="text-sm">
            Allowed since {new Date(settings.cloudProcessingAcknowledgedAt).toLocaleString()}.{' '}
            <button type="button" className="underline" onClick={() => void updateSettings(db, workspace.id, { cloudProcessingAcknowledgedAt: null })}>
              Withdraw
            </button>
          </p>
        ) : (
          <div className="space-y-2 text-sm">
            <p>{live ? 'Not allowed yet: nothing is sent to the provider.' : 'Not needed in mock mode.'}</p>
            {live && (
              <button
                type="button"
                className="btn-secondary"
                onClick={async () => {
                  await updateSettings(db, workspace.id, { cloudProcessingAcknowledgedAt: nowIso() });
                  await releaseConsentWaits(db);
                  runner.wake();
                }}
              >
                Allow AI processing
              </button>
            )}
          </div>
        )}
      </div>

      <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => void saveBudget(e)}>
        <div>
          <label htmlFor="daily-budget" className="field-label">
            Daily token budget (local limit)
          </label>
          <input id="daily-budget" inputMode="numeric" className="field-input" value={budget ?? String(settings.aiBudget.dailyTokenBudget)} onChange={(e) => setBudget(e.target.value)} />
        </div>
        <div>
          <label htmlFor="rpm" className="field-label">
            Max requests per minute
          </label>
          <input id="rpm" inputMode="numeric" className="field-input" value={rpm ?? String(settings.aiBudget.maxRequestsPerMinute)} onChange={(e) => setRpm(e.target.value)} />
        </div>
        <button type="submit" className="btn-secondary">
          Save budget
        </button>
        <button
          type="button"
          className="btn-secondary"
          onClick={() => {
            setBudget(String(DEFAULT_AI_BUDGET.dailyTokenBudget));
            setRpm(String(DEFAULT_AI_BUDGET.maxRequestsPerMinute));
          }}
        >
          Defaults
        </button>
      </form>
      <p className="muted text-xs">
        Groq's free tier allows roughly 8,000 tokens per minute per model on this kind of account; limits vary by account and can change. The local budget stops
        processing before it is used up and never switches to a paid model.
      </p>

      <div className="space-y-1" data-testid="usage-summary">
        <h3 className="font-medium">Today's usage ({usage?.day})</h3>
        {!usage || (usage.requests === 0 && usage.cachedResults === 0) ? (
          <p className="muted">No AI requests today.</p>
        ) : (
          <>
            <p className="text-sm">
              {usage.requests} requests · {usage.totalTokens.toLocaleString()} tokens · {usage.cachedResults} served from cache · {usage.rateLimitErrors} rate-limited ·{' '}
              {usage.failedRequests} failed · {usage.repairs} repaired
            </p>
            <ul className="muted text-xs">
              {usage.byModel.map((m) => (
                <li key={`${m.provider}-${m.model}`}>
                  {m.provider === 'mock' ? 'Mock (no real tokens)' : m.provider} · {m.model}: {m.requests} requests, {m.totalTokens.toLocaleString()} tokens
                </li>
              ))}
            </ul>
          </>
        )}
        <p className="muted text-xs">
          This session: {ai.session.requests} requests, {ai.session.cachedResults} cached, {ai.session.failures} failed.
        </p>
      </div>
      <button
        type="button"
        className="btn-secondary"
        onClick={async () => {
          await clearAiCache(db);
          setMessage('Cached AI results cleared. Future requests will be made fresh.');
        }}
      >
        Clear cached AI results
      </button>
      {message && (
        <Notice role="status" tone="info">
          {message}
        </Notice>
      )}
    </div>
  );
}
