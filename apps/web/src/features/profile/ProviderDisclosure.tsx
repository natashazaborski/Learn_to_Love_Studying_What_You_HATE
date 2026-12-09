import type { GatewayHealthState } from '../../hooks/use-gateway-health';

/** States plainly who will receive the content before anything is sent. */
export function ProviderDisclosure({ gateway, what }: { gateway: GatewayHealthState; what: string }) {
  if (gateway.status !== 'online') {
    return <p className="muted">Checking which AI provider is configured…</p>;
  }
  if (gateway.health.mockMode) {
    return (
      <p className="text-sm text-stone-700 dark:text-stone-300" data-testid="provider-disclosure">
        Mock mode: {what} stays on this computer. The mock provider produces synthetic results without any AI model.
      </p>
    );
  }
  return (
    <p className="text-sm text-stone-700 dark:text-stone-300" data-testid="provider-disclosure">
      {what} will be sent through your local gateway to <strong>Groq</strong> ({gateway.health.models.text}) for processing, under Groq's terms. Nothing else from
      your workspace is sent. This is not on-device processing.
    </p>
  );
}
