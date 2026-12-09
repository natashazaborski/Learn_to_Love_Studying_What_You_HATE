import type { GatewayHealthState } from '../hooks/use-gateway-health';

/** Compact, honest description of the active AI provider. */
export function ProviderBadge({ state }: { state: GatewayHealthState }) {
  if (state.status === 'checking') return <span className="muted">Checking…</span>;
  if (state.status === 'offline') {
    return <span className="text-sm font-medium text-amber-800 dark:text-amber-300">Gateway not reachable</span>;
  }
  const { health } = state;
  return (
    <span className="inline-flex flex-wrap items-center gap-2 text-sm">
      <span className="font-medium" data-testid="active-provider">
        {health.provider === 'mock' ? 'Mock provider' : 'Groq'}
      </span>
      {health.mockMode && (
        <span className="rounded bg-amber-100 px-1.5 py-0.5 text-xs font-medium text-amber-900 dark:bg-amber-900/40 dark:text-amber-200">
          Mock mode · synthetic responses
        </span>
      )}
      {!health.configured && (
        <span className="rounded bg-red-100 px-1.5 py-0.5 text-xs font-medium text-red-900 dark:bg-red-900/40 dark:text-red-200">
          Not configured
        </span>
      )}
    </span>
  );
}
