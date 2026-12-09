# Architecture

This document describes the Phase 01 foundation and the boundaries later phases build on. The source of truth for product intent is [PROACTIVE_STUDY_APP_MASTER_PLAN.md](../PROACTIVE_STUDY_APP_MASTER_PLAN.md).

## Principles

1. **Local-first.** All student data is in the browser (IndexedDB via Dexie). There is no server-side database or account.
2. **Stateless gateway.** A small Node/Hono process holds provider credentials and performs allow-listed AI operations. It stores nothing.
3. **Provider-agnostic.** Learning logic depends on the `ModelProvider` interface, never on a vendor SDK.
4. **Deterministic where possible.** Scores, state transitions and scheduling are code, not model output. The model proposes content and suggests actions; code decides.
5. **Validate at every boundary.** Zod schemas from `@study-coach/core` guard IndexedDB writes, gateway requests, provider outputs and gateway responses in the browser.

## Packages and boundaries

| Package | Depends on | May not depend on |
|---|---|---|
| `packages/core` | `zod` | anything app-specific |
| `packages/prompts` | nothing | (imported by the gateway only) |
| `tests/fixtures` | `core` | |
| `apps/gateway` | `core`, `prompts`, `fixtures`, `hono`, `groq-sdk` | `apps/web` |
| `apps/web` | `core`, `fixtures` (lazy, demo only), `dexie`, React | `groq-sdk`, `prompts`, `apps/gateway` (enforced by ESLint) |

Inside `apps/web`, React components never call Dexie tables for writes directly. All writes go through `src/db/repositories/*`. Components may read through `useLiveQuery` for reactive display.

## Browser persistence

`apps/web/src/db/database.ts` defines `StudyCoachDB` with typed `EntityTable`s for all 24 tables. Interests are embedded in the learning profile, as in master plan §3.3, so the 25 entities map to 24 tables.

- **Identity.** On first run, `initializeWorkspace` creates a workspace with `crypto.randomUUID()` inside a single read-write transaction. IndexedDB serializes those transactions across tabs, so two tabs cannot create two workspaces. The UUID labels records. It is not a fingerprint or an auth token.
- **Ownership.** Every course-owned record carries an indexed `courseId`. `deleteCourse` deletes the course and all of its records (the tables in `COURSE_SCOPED_TABLES`) in one transaction. Creating a child requires its parent to exist inside the same transaction, which prevents orphans.
- **Large binaries.** Original file bytes live in `blobs` (as `ArrayBuffer`), separate from `documents` metadata, so listing documents never loads binary data.
- **Idempotency.** Course creation accepts a client-generated id: a retry with the same id returns the existing record, and a conflicting reuse is rejected. Documents are deduplicated per course by SHA-256 (a unique compound index). Responses, evaluations, jobs, flashcards and mastery records have unique keys ready for later phases.
- **Validation.** Every write is parsed with the matching Zod schema. `ApplicationSettings` is a strict object, so unknown fields such as an API key cannot be persisted.
- **Errors.** Dexie, DOM and Zod errors are normalized into `RepositoryError` (`NOT_FOUND`, `VALIDATION_FAILED`, `CONFLICT`, `STORAGE_QUOTA_EXCEEDED`, `DATABASE_UNAVAILABLE`, `CORRUPTED_DATA`, `CONFIRMATION_REQUIRED`, `UNKNOWN`).
- **Reset.** `resetWorkspace(db, RESET_CONFIRMATION)` clears every table in one transaction and creates a new workspace. The UI requires the user to type `RESET`.

### Migrations

`MIGRATIONS` is an append-only list of `{ version, stores, upgrade? }`. Rules:

- Never edit a released entry. Add a new version.
- An `upgrade` runs inside Dexie's version-change transaction. If it throws, it is wrapped as `MigrationError`, the whole upgrade rolls back, and the database stays at the previous version with all data intact. The tests prove this with a migration that deletes data and then fails.
- `openDatabase` never deletes, recreates or clears a database. Failures surface as a typed `DatabaseOpenError` (`unavailable`, `newer_version`, `migration_failed`, `quota_exceeded`, `blocked`, `unknown`), and the UI explains them.
- If the stored database was written by a newer app version, `openDatabase` refuses to use it (Dexie 4 would otherwise open it silently), so old code cannot write data the new schema does not expect.

## AI provider abstraction

Defined in `packages/core/src/types/provider.ts`:

```ts
interface ModelProvider {
  id: 'mock' | 'groq';
  configured: boolean;
  capabilities(model): { text; structuredJson; strictJsonSchema; vision };
  generate<T>(request: ModelRequest<T>): Promise<ModelResult<T>>;
}
```

- `ModelRequest` carries the request id, operation, model, messages (text parts; image parts are reserved for the vision phase), an output spec (text, or JSON with a Zod schema plus a JSON Schema), a token budget and an `AbortSignal` for timeouts and cancellation.
- `ModelResult` is a discriminated union. On success it carries the validated output; on failure, a normalized `ProviderError`. Both carry provider id, model id, request id, optional token usage and warnings.
- Every structured result passes through `parseStructuredOutput`, whatever the provider claims about strict modes.
- Unsupported operations return a typed `UNSUPPORTED_CAPABILITY` error (for example, image input to a text-only model) without making a network call.

**MockProvider** (`apps/gateway/src/adapters/mock.ts`) is deterministic, needs no network, labels its output as synthetic, and can simulate `malformed_output`, `rate_limited`, `timeout` (it waits until the gateway aborts) and `provider_error`.

**GroqProvider** (`apps/gateway/src/adapters/groq.ts`) uses the official `groq-sdk` with:
- an explicit `baseURL` (a stray `GROQ_BASE_URL` cannot redirect credentials)
- `maxRetries: 0` (the gateway owns retry policy and quota use)
- `logLevel: 'off'`
- strict `json_schema` output for models known to support it, and `json_object` for unknown models
- error mapping by SDK error class, without forwarding raw provider messages

Adding Gemini or a local model means one new adapter plus a `case` in `createProvider`. Nothing in core or the web app changes.

## Gateway

`POST /api/ai` accepts only `{ requestId, operation, schemaVersion, input, params? }`, validated per operation with strict schemas. The gateway owns:

- **Operations.** `apps/gateway/src/operations` defines, for each allow-listed operation, its request schema, output schema, prompt (from `@study-coach/prompts`), model tier and token budget, plus extra semantic checks. `diagnostic.ping` checks that the model cited only the source chunk it was given.
- **Model selection.** The tier maps to `GROQ_TEXT_MODEL` or `GROQ_FAST_MODEL`. The browser cannot name a model.

Middleware and guards, in order:

1. Structured request logging (metadata only: method, path, status, duration, operation, error code)
2. Secure headers
3. Host and origin guard: Host must be loopback (defeats DNS rebinding), Origin must be allow-listed when present, and `Sec-Fetch-Site: cross-site` is rejected
4. Restricted CORS (fallback only; the web app uses a same-origin Vite proxy)
5. JSON content-type check, per-origin fixed-window rate limit, body size limit (32 KB by default)
6. Schema validation, provider configuration check (no silent fallback), and a timeout via `AbortSignal.timeout` combined with client disconnect, guarded by a race in case an adapter ignores its signal

Errors are always `{ ok: false, requestId, error: ProviderError }` with a matching HTTP status (for example 429 plus `Retry-After`, 504 for timeouts, 502 for malformed output).

`GET /api/health` reports version, contract version, active provider, mock mode, whether configuration is complete, secret-free configuration issues, model ids and allowed operations.

The gateway binds to `127.0.0.1` and refuses non-loopback hosts unless `GATEWAY_ALLOW_NON_LOOPBACK=true`. It must not be exposed publicly with a shared key (master plan §13.2).

## Future learning orchestrator (Phase 03)

The contract lives in `packages/core/src/types/orchestrator.ts`. The orchestrator receives an `OrchestratorContext` (profile, knowledge graph, session, retrieved sources, mastery, latest response and evaluation, misconceptions, remaining time, due reviews) and is split into:

1. **ActionSelector.** Pure and deterministic: chooses the next `LearningAction`.
2. **ContentGenerator.** Requests educational content for that action through the gateway.
3. **Validation.** Zod schemas and source-reference resolution.
4. **TransitionApplier.** The only writer. It applies one idempotent transaction per step (evaluation, mastery event, state and review changes).
5. **UI.** Renders validated content only.

The model may *suggest* an action inside validated output, but it never writes to the database or triggers actions directly.

## Shared vocabulary

`packages/core/src/constants` defines `MASTERY_STATES`, `LEARNING_ACTIONS`, `ASSESSMENT_FORMATS`, `QUESTION_MODES`, `SESSION_PHASES`, `AI_OPERATIONS` and `PROVIDER_ERROR_CODES`. `scoreRubric` computes scores from element-level judgments: weights in code, half credit for partial answers, and every essential element required for a pass.
