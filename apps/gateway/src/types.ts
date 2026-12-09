import type { ProviderErrorCode } from '@study-coach/core';

/** Per-request variables available through Hono's context. */
export interface GatewayEnv {
  Variables: {
    gatewayRequestId: string;
    errorCode?: ProviderErrorCode;
    operation?: string;
    provider?: string;
  };
}
