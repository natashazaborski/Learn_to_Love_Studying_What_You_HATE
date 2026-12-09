import { useState } from 'react';
import { MOCK_SIMULATIONS, type MockSimulation } from '@study-coach/core';
import type { GatewayHealthState } from '../../hooks/use-gateway-health';
import { describeClientError, type FriendlyError } from '../../lib/error-messages';
import { runDiagnostic, type OperationSuccess } from '../../providers/gateway-client';

const SIMULATION_LABELS: Record<MockSimulation, string> = {
  success: 'Normal response',
  malformed_output: 'Malformed output',
  malformed_once: 'Malformed, then repaired',
  rate_limited: 'Rate limited',
  timeout: 'Timeout',
  provider_error: 'Provider outage',
};

type Outcome =
  | { kind: 'idle' }
  | { kind: 'running' }
  | { kind: 'success'; response: OperationSuccess<'diagnostic.ping'> }
  | { kind: 'failure'; error: FriendlyError; code: string };

/** Connection test. Sends a fixed probe only; no student content leaves the browser. */
export function DiagnosticsPanel({ gateway }: { gateway: GatewayHealthState }) {
  const [outcome, setOutcome] = useState<Outcome>({ kind: 'idle' });
  const [simulate, setSimulate] = useState<MockSimulation>('success');
  const mockMode = gateway.status === 'online' && gateway.health.mockMode;

  async function run() {
    setOutcome({ kind: 'running' });
    const result = await runDiagnostic(mockMode ? { simulate } : {});
    setOutcome(
      result.ok
        ? { kind: 'success', response: result.data }
        : { kind: 'failure', error: describeClientError(result.error), code: result.error.code },
    );
  }

  return (
    <div className="space-y-4">
      <p className="muted">
        Sends a fixed test request through the gateway using synthetic content only. None of your courses or profile data is sent.
      </p>
      <div className="flex flex-wrap items-end gap-3">
        {mockMode && (
          <div>
            <label htmlFor="simulate" className="field-label">
              Mock scenario
            </label>
            <select
              id="simulate"
              className="field-input"
              value={simulate}
              onChange={(event) => setSimulate(event.target.value as MockSimulation)}
            >
              {MOCK_SIMULATIONS.map((value) => (
                <option key={value} value={value}>
                  {SIMULATION_LABELS[value]}
                </option>
              ))}
            </select>
          </div>
        )}
        <button type="button" className="btn-primary" onClick={() => void run()} disabled={outcome.kind === 'running'}>
          {outcome.kind === 'running' ? 'Testing…' : 'Run AI connection test'}
        </button>
      </div>

      <div aria-live="polite" data-testid="diagnostic-result">
        {outcome.kind === 'success' && (
          <div className="rounded-md border border-teal-200 bg-teal-50 p-4 dark:border-teal-900 dark:bg-teal-950/40">
            <p className="font-medium text-teal-900 dark:text-teal-200">Connection test succeeded</p>
            <p className="muted mt-1">
              {outcome.response.meta.mock ? 'Mock provider' : outcome.response.meta.provider} · model {outcome.response.meta.model}
              {outcome.response.meta.usage ? ` · ${outcome.response.meta.usage.totalTokens} tokens` : ''}
              {outcome.response.meta.repaired ? ' · repaired once' : ''}
            </p>
            <div className="mt-3 space-y-2 text-sm">
              <p className="font-medium">Sample tutoring turn: {outcome.response.output.tutorTurn.conceptTitle}</p>
              <p className="whitespace-pre-line">{outcome.response.output.tutorTurn.explanation}</p>
              <p>
                <span className="font-medium">Question:</span> {outcome.response.output.tutorTurn.question}
              </p>
              <p className="muted">{outcome.response.output.message}</p>
            </div>
          </div>
        )}
        {outcome.kind === 'failure' && (
          <div role="alert" className="rounded-md border border-red-200 bg-red-50 p-4 dark:border-red-900 dark:bg-red-950/40">
            <p className="font-medium text-red-900 dark:text-red-200">{outcome.error.title}</p>
            <p className="mt-1 text-sm text-red-900 dark:text-red-200">{outcome.error.detail}</p>
            <p className="muted mt-2">Error code: {outcome.code}</p>
          </div>
        )}
      </div>
    </div>
  );
}
