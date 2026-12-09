import { useCallback, useEffect, useState } from 'react';
import type { GatewayHealth } from '@study-coach/core';
import { fetchGatewayHealth, type ClientError } from '../providers/gateway-client';

export type GatewayHealthState =
  | { status: 'checking' }
  | { status: 'online'; health: GatewayHealth }
  | { status: 'offline'; error: ClientError };

export function useGatewayHealth(): { state: GatewayHealthState; refresh: () => void } {
  const [state, setState] = useState<GatewayHealthState>({ status: 'checking' });
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    void fetchGatewayHealth({ signal: controller.signal, timeoutMs: 5_000 }).then((result) => {
      if (controller.signal.aborted) return;
      setState(result.ok ? { status: 'online', health: result.data } : { status: 'offline', error: result.error });
    });
    return () => controller.abort();
  }, [nonce]);

  const refresh = useCallback(() => {
    setState({ status: 'checking' });
    setNonce((n) => n + 1);
  }, []);
  return { state, refresh };
}
