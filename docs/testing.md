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

---

# Phase 02 test coverage

| Area | Where | Highlights |
|---|---|---|
| Deterministic core | `packages/core/src/phase2.test.ts` | title normalization, contrasting-pair detection, grounding quotes, prerequisite cycles and ordering, exam relevance and priority, outline exclusion scan, interest matching, document classification |
| Ingestion | `apps/web/src/ingestion/ingestion.test.ts` | real PDF.js parsing of generated PDFs, PPTX/DOCX/Markdown/text parsers, page and slide provenance, image-only pages, ZIP bombs, entry limits, DTD rejection, corrupted files, chunker determinism and question/answer grouping |
| Database and migration | `apps/web/src/db/*.test.ts` | v1 → v2 upgrade of Phase 01 records, profile versioning and draft approval, document/exam repositories, concept merge preserving sources and mastery, relationship cycle blocking |
| Job queue | `apps/web/src/ingestion/pipeline/pipeline.test.ts` | idempotent enqueue, two-tab lease and abandoned-job recovery, rate-limit wait then success, resume after refresh without re-parsing, attempt limit, cancellation, consent pause, backoff |
| AI service | `apps/web/src/providers/ai-service.test.ts` | consent gate, cache, daily budget, contract validation, rate pacing |
| Gateway operations | `apps/gateway/src/operations/operations.test.ts` | every operation served, grounding rejection, injection handling, bounded repair, normalized failures, budgets and capability errors |
| Pipeline evaluation | `tests/evals/pipeline.test.ts` | real files → concepts → graph → exam scope → coverage with the mock provider, including duplicate-concept review, preservation of student edits and mastery, course isolation, and different teaching contexts for two different profiles |
| End to end | `tests/e2e/phase2.spec.ts` | profile import and interview, course and exam setup, real in-browser parsing under the production CSP, failure recovery, rejection of bad files, course isolation, persistence across refresh |

The mock provider is deterministic and only recognises simple definitional sentences, so the evaluations measure plumbing and safety properties, not model quality.

## Optional live evaluation

```bash
ENABLE_LIVE_AI_TESTS=true pnpm test:live
```

Needs `GROQ_API_KEY` in `.env.local`. Sends only synthetic content (about 20 requests, roughly 25,000 tokens, paced for the free-tier per-minute limit; allow 5 minutes). It checks schema validity, source grounding, resistance to an embedded instruction, relationship and consolidation sanity, exam-scope mapping, profile normalization without diagnoses, and that two different profiles produce different teaching contexts for the same concept. It also measures how often the diagnostic needs the repair request. Treat the results as a smoke-level baseline: one small synthetic course says little about general quality.
