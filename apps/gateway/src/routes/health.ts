import { Hono } from 'hono';
import { AI_CONTRACT_VERSION, AI_OPERATIONS, APP_VERSION, type GatewayHealth } from '@study-coach/core';
import { modelFor } from '../adapters';
import type { AppDeps } from '../app';
import type { GatewayEnv } from '../types';

/** Reports availability and configuration state. Never includes secret values. */
export function healthRoute({ config, configIssues, provider }: AppDeps) {
  const route = new Hono<GatewayEnv>();
  route.get('/', (c) => {
    const body: GatewayHealth = {
      status: 'ok',
      version: APP_VERSION,
      contractVersion: AI_CONTRACT_VERSION,
      provider: provider.id,
      mockMode: provider.id === 'mock',
      configured: provider.configured && configIssues.length === 0,
      configurationIssues: configIssues,
      models: { text: modelFor(config, 'text'), fast: modelFor(config, 'fast') },
      operations: [...AI_OPERATIONS],
    };
    c.header('Cache-Control', 'no-store');
    return c.json(body);
  });
  return route;
}
