import { defineConfig } from 'vitest/config';

/**
 * Optional live provider smoke tests. Never part of `pnpm test` or CI.
 * Run with: ENABLE_LIVE_AI_TESTS=true GROQ_API_KEY=... pnpm test:live
 * They make real, quota-consuming requests using synthetic content only.
 */
export default defineConfig({
  test: {
    name: 'live',
    include: ['tests/live/**/*.live.test.ts'],
    environment: 'node',
    testTimeout: 240_000,
    hookTimeout: 60_000,
    fileParallelism: false,
  },
});
