import { defineConfig } from 'vitest/config';

/** Unit, database, gateway and fixture-eval tests. Live provider tests live in vitest.live.config.ts. */
export default defineConfig({
  test: {
    projects: [
      { test: { name: 'core', include: ['packages/core/src/**/*.test.ts'], environment: 'node' } },
      { test: { name: 'gateway', include: ['apps/gateway/src/**/*.test.ts'], environment: 'node' } },
      {
        test: {
          name: 'web',
          include: ['apps/web/src/**/*.test.ts'],
          environment: 'node',
          setupFiles: ['apps/web/src/test/setup.ts'],
        },
      },
      { test: { name: 'evals', include: ['tests/evals/**/*.test.ts'], environment: 'node', setupFiles: ['tests/evals/setup.ts'], testTimeout: 30_000 } },
    ],
  },
});
