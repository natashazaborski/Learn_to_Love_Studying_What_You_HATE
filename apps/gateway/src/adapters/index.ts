import type { ModelProvider } from '@study-coach/core';
import type { GatewayConfig } from '../config/env';
import { GroqProvider } from './groq';
import { MOCK_MODEL_ID, MockProvider } from './mock';

export { GroqProvider, MockProvider, MOCK_MODEL_ID };

/** Creates the explicitly configured provider. There is no silent fallback to mock. */
export function createProvider(config: GatewayConfig): ModelProvider {
  switch (config.provider) {
    case 'mock':
      return new MockProvider();
    case 'groq':
      return new GroqProvider({ apiKey: config.groq.apiKey, timeoutMs: config.requestTimeoutMs });
  }
}

/** Resolves the model id for a tier. The browser never chooses models. */
export function modelFor(config: GatewayConfig, tier: 'text' | 'fast'): string {
  if (config.provider === 'mock') return MOCK_MODEL_ID;
  return tier === 'text' ? config.groq.textModel : config.groq.fastModel;
}
