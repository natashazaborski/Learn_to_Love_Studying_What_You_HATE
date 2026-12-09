# Study Coach (working title)

An open-source, local-first, **proactive** AI study coach for university students who struggle to engage with material they find dull.

> **The student does not prompt the AI to learn. The AI prompts the student to learn.**

The coach will organise course material, explain concepts through the student's own interests, ask questions, evaluate answers, find misconceptions, schedule reviews and prepare the student for their exam. See [PROACTIVE_STUDY_APP_MASTER_PLAN.md](PROACTIVE_STUDY_APP_MASTER_PLAN.md) for the full product and engineering specification.

## Project status

**Phase 01: foundation.** This is not a finished study coach. Today the repository provides:

- a persistent local workspace in IndexedDB (no account, no cloud database)
- course create, edit and delete, with data that survives reloads
- shared TypeScript types and Zod schemas for every planned record
- a provider-agnostic AI layer with a deterministic **mock provider** and a **Groq** adapter
- a stateless, loopback-only API gateway that holds provider keys server-side
- an accessible app shell with honest "upcoming" placeholders for unbuilt features
- unit, database, gateway and end-to-end tests, plus CI

Course ingestion, the proactive tutoring loop, handwriting, planning, flashcards and mock exams come in later phases (master plan §18).

## Requirements

- **Node.js** 22.12 or newer (developed on Node 24)
- **pnpm** 12 or newer. The exact version is pinned in `package.json` (`packageManager`), so `corepack enable` installs it for you.
- No API key, paid service, hosted database or user account is required.

## Quick start (mock mode, no credentials)

```bash
corepack enable          # once, to get the pinned pnpm version
pnpm install
pnpm dev                 # starts the gateway (127.0.0.1:3001) and the web app (127.0.0.1:5173)
```

Open **http://127.0.0.1:5173**. On first visit the app creates a local workspace and shows the onboarding screen. Settings → *Run AI connection test* should succeed with a synthetic response from the mock provider.

Mock mode is the default: `AI_PROVIDER=mock`, or simply no `.env.local` at all. The mock provider never touches the network and returns clearly labelled synthetic data. In mock mode the Settings page can also simulate rate limits, timeouts, malformed output and outages.

To try the app with content, use **Load synthetic demo data** on the onboarding or settings page. It adds an invented student profile and a small economics course, both labelled *synthetic*. Demo data is never loaded automatically.

## Commands

| Command | What it does |
|---|---|
| `pnpm install` | Install dependencies from the committed lockfile |
| `pnpm dev` | Run gateway (`tsx watch`) and web app (Vite) together |
| `pnpm build` | Production builds: `apps/gateway/dist`, `apps/web/dist` |
| `pnpm start` | Serve the production builds locally (gateway + `vite preview` on :4173) |
| `pnpm typecheck` | TypeScript strict checks for every package and the tests |
| `pnpm lint` | ESLint, including the browser/server security boundaries |
| `pnpm test` | Unit, database (fake-indexeddb), gateway and fixture-eval tests |
| `pnpm test:e2e` | Build, then Playwright tests at desktop and mobile sizes (mock provider) |
| `pnpm test:live` | **Optional** live Groq smoke test; skipped unless explicitly enabled |
| `pnpm check:bundle` | Build with a canary API key and prove it never reaches the browser bundle |

First-time E2E setup: `pnpm exec playwright install chromium`.

## Using Groq (optional)

The Groq adapter runs only inside the gateway process. Your key never reaches the browser, IndexedDB, logs or exports.

1. Create a key in the Groq console. Check Groq's current [terms](https://console.groq.com/docs/legal/services-agreement), [data controls](https://console.groq.com/docs/your-data) and [rate limits](https://console.groq.com/docs/rate-limits).
2. Copy the example environment file. `.env.local` is git-ignored.
   ```bash
   cp .env.example .env.local
   ```
3. Edit `.env.local`:
   ```env
   AI_PROVIDER=groq
   GROQ_API_KEY=your-key-here
   ```
   Never put the key in a `VITE_`-prefixed variable. Those are compiled into the browser bundle.
4. Verify the model identifiers (`GROQ_TEXT_MODEL`, `GROQ_FAST_MODEL`) against Groq's [current model catalog](https://console.groq.com/docs/models). The defaults are configurable starting points, not guarantees.
5. Restart `pnpm dev`. Settings shows *Groq*, and the connection test sends **synthetic content only**.

If you select `groq` without a key, the gateway reports a configuration error (in its console, in `/api/health` and in Settings). It does **not** silently switch to mock results.

Optional live smoke test (uses a little quota):

```bash
ENABLE_LIVE_AI_TESTS=true pnpm test:live     # reads GROQ_API_KEY from .env.local
```

## Architecture at a glance

```text
Browser (React + Dexie/IndexedDB)            Loopback gateway (Node + Hono)       Provider
┌───────────────────────────────┐  /api/*   ┌───────────────────────────────┐
│ UI routes → repositories → DB │ ────────▶ │ origin/host guard, rate limit │ ──▶ Groq
│ gateway client (validated)    │ same-     │ allow-listed operations only  │     (or mock,
│ all student data stays here   │ origin    │ owns prompts + model choice   │      no network)
└───────────────────────────────┘ proxy     │ stateless; keys live here     │
                                            └───────────────────────────────┘
```

```text
apps/web          React + Vite + Tailwind frontend; IndexedDB via Dexie (src/db)
apps/gateway      Hono gateway: routes, adapters (mock, groq), guards, config, middleware
packages/core     Shared constants, Zod schemas, types, rubric scoring, mastery ordering, orchestrator contract
packages/prompts  Versioned system prompts (gateway only)
tests/fixtures    Synthetic economics fixtures (@study-coach/fixtures)
tests/evals       Fixture-integrity evals (source grounding, rubric scoring)
tests/e2e         Playwright specs
tests/live        Optional live-provider tests (never in CI)
docs/             Architecture, privacy and storage, testing
```

More detail:
- [docs/architecture.md](docs/architecture.md): module boundaries, provider abstraction, gateway contract, database and migrations, orchestrator plan
- [docs/privacy-and-storage.md](docs/privacy-and-storage.md): where data lives, what is sent where, and browser-storage limitations
- [docs/testing.md](docs/testing.md): test layout and how to run each suite

## Privacy in one paragraph

Student data lives only in this browser's IndexedDB on this device. Nothing syncs between devices, and the app has no analytics or telemetry. Browser data can be lost if site data is cleared or the browser evicts it, and IndexedDB is not encrypted by this app. **Local-first does not mean offline or private inference.** When live AI features arrive, the selected study content needed for a request will be sent to the configured provider under its terms. See [docs/privacy-and-storage.md](docs/privacy-and-storage.md).

## Known limitations (Phase 01)

- No course ingestion, tutoring loop, planning, flashcards, mock exams, backup/restore or PWA/offline shell yet.
- The Groq adapter is tested against a local fake server driving the real SDK. No live Groq request was made during development. The `reasoning_effort` parameter and strict JSON-schema support for the default models follow Groq's documentation and need confirming with a live smoke test.
- The gateway rate limiter is in-memory. That suits one local process, but it is not enough for a public deployment (master plan §13.2).
- Multi-tab writes are serialized by IndexedDB transactions, but other tabs do not yet get live notification of a workspace reset.

## Contributing and license

See [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md). Licensed under the [Apache License 2.0](LICENSE). Dependencies and any AI models you use keep their own licenses and terms.
