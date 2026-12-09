import { Hono } from 'hono';
import { AI_CONTRACT_VERSION, AI_OPERATIONS, APP_VERSION, type GatewayHealth } from '@study-coach/core';
import { modelFor } from '../adapters';
import type { AppDeps } from '../app';
import { OPERATIONS, operationPromptVersion } from '../operations';
import type { GatewayEnv } from '../types';

/** Reports availability, configuration state and model routing. Never includes secret values. */
export function healthRoute({ config, configIssues, provider }: AppDeps) {
  const route = new Hono<GatewayEnv>();
  route.get('/', (c) => {
    const routing = Object.fromEntries(
      AI_OPERATIONS.map((op) => {
        const tier = OPERATIONS[op].modelTier;
        return [op, { model: modelFor(config, tier), promptVersion: operationPromptVersion(op), tier }];
      }),
    );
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
      routing,
    };
    c.header('Cache-Control', 'no-store');
    return c.json(body);
  });
  return route;
}
