import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end tests against the production build: the bundled gateway in mock
 * mode plus `vite preview` with the same-origin /api proxy. Ports differ from
 * the dev defaults so a running `pnpm dev` does not interfere.
 * Run `pnpm build` first (`pnpm test:e2e` does).
 */
const GATEWAY_PORT = 3101;
const WEB_PORT = 4173;

export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : [['list']],
  use: {
    baseURL: `http://127.0.0.1:${WEB_PORT}`,
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile', use: { ...devices['Pixel 7'] } },
  ],
  webServer: [
    {
      command: 'pnpm --filter @study-coach/gateway start',
      url: `http://127.0.0.1:${GATEWAY_PORT}/api/health`,
      reuseExistingServer: false,
      env: {
        GATEWAY_ENV_FILE: 'none',
        AI_PROVIDER: 'mock',
        GROQ_API_KEY: '',
        GATEWAY_HOST: '127.0.0.1',
        GATEWAY_PORT: String(GATEWAY_PORT),
        // Short timeout so the "timeout" mock scenario finishes quickly.
        AI_REQUEST_TIMEOUT_MS: '1500',
        GATEWAY_RATE_LIMIT_PER_MINUTE: '1000',
      },
    },
    {
      command: 'pnpm --filter @study-coach/web start',
      url: `http://127.0.0.1:${WEB_PORT}`,
      reuseExistingServer: false,
      env: { GATEWAY_HOST: '127.0.0.1', GATEWAY_PORT: String(GATEWAY_PORT) },
    },
  ],
});
