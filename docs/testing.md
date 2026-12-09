# Testing

All automated tests use the **mock provider** or a local fake server. None of them make network requests to an AI provider.

| Suite | Command | Location | Notes |
|---|---|---|---|
| Core | `pnpm test` | `packages/core/src/**/*.test.ts` | Schemas, discriminated unions, rubric scoring, mastery ordering |
| Gateway | `pnpm test` | `apps/gateway/src/**/*.test.ts` | Config, mock provider, Groq adapter (real SDK against a local fake HTTP server), HTTP routes, guards, rate limits, log hygiene |
| Web / database | `pnpm test` | `apps/web/src/**/*.test.ts` | Repositories and migrations on `fake-indexeddb`; gateway client with a fake `fetch` |
| Evals | `pnpm test` | `tests/evals` | Fixture integrity: source grounding, rubric-derived scores, evidence taken from the answer, synthetic labelling |
| End-to-end | `pnpm test:e2e` | `tests/e2e` | Playwright against the production build, desktop and Pixel 7 viewports |
| Live (optional) | `pnpm test:live` | `tests/live` | Real Groq request with synthetic content. Skipped unless `ENABLE_LIVE_AI_TESTS=true` and `GROQ_API_KEY` is set. Never run in CI. |
| Bundle secrets | `pnpm check:bundle` | `scripts/check-bundle-secrets.mjs` | Builds with a canary key and scans `apps/web/dist` |

Run a single project with `pnpm vitest run --project web` (or `core`, `gateway`, `evals`).

## End-to-end setup

```bash
pnpm exec playwright install chromium   # once
pnpm test:e2e                           # builds, then starts the gateway on :3101 and vite preview on :4173
```

The E2E web servers use their own ports and set `GATEWAY_ENV_FILE=none`, so a running `pnpm dev` or a local `.env.local` with a real key cannot affect them. The gateway timeout is shortened to 1.5 seconds so the timeout scenario finishes quickly.

## Why fake-indexeddb is not enough

`fake-indexeddb` covers repository logic, transactions and migrations quickly. Persistence across reloads, multiple tabs and real browser quota behaviour are verified in Playwright with real Chromium IndexedDB (master plan §16).

## Writing tests

- Test behaviour that matters to students or to security, not coverage numbers.
- Give each database test its own uniquely named database (`openTestDb()` in `apps/web/src/test/helpers.ts`).
- Never put real student information in fixtures. Add synthetic data to `tests/fixtures` and label it as synthetic.
