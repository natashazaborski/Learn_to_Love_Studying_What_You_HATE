# Study Coach (working title)

An open-source, local-first, **proactive** AI study coach for university students who struggle to engage with material they find dull.

> **The student does not prompt the AI to learn. The AI prompts the student to learn.**

The coach will organise course material, explain concepts through the student's own interests, ask questions, evaluate answers, find misconceptions, schedule reviews and prepare the student for their exam. See [PROACTIVE_STUDY_APP_MASTER_PLAN.md](PROACTIVE_STUDY_APP_MASTER_PLAN.md) for the full product and engineering specification.

## Project status

**Phase 02: personal context, course ingestion and knowledge graph.** The coach can now get to know the student and organise their course, but it does **not** teach yet (that is Phase 03). Today the app provides:

- **Personal profile.** Import a Markdown profile written by the student's own AI assistant, or answer a short one-question-at-a-time interview. The student reviews and edits everything, sees what they said versus what the AI inferred, and approves it before it becomes their profile. Profiles are versioned, and nothing is replaced without confirmation.
- **Course and exam setup.** Course details, exam date and time zone, known exam format, weekly study windows and a time-remaining countdown. The planner itself is a later phase; this phase only stores the inputs.
- **Document ingestion, entirely in the browser.** PDF (PDF.js), PPTX, DOCX, Markdown and text, with page and slide provenance, image-only pages and diagrams flagged (never silently dropped), ZIP-bomb and XML hardening, and original files kept locally.
- **Local search.** MiniSearch index per course; no embeddings or vector database.
- **AI concept extraction** with source grounding (invented sources and non-verbatim quotes are rejected), consolidation of duplicate concepts (merge only when certain, otherwise ask the student), a prerequisite graph that can never contain a cycle, and exam-relevance classification with the supporting evidence shown.
- **Coverage audit** with four deliberately separate measures: documents processed, exam objectives mapped, material accounted for, and mastery. It never shows a combined "readiness" percentage.
- **Personalized teaching contexts** generated on demand for a concept (never for the whole course up front), with the analogy's limits, and a recommendation for a conventional explanation when personalization would not help.
- **Resumable processing.** A persistent local job queue with leases, checkpoints, backoff and cancellation. Processing runs while the app is open and resumes from the last step when the student returns.
- **Usage controls.** Local daily token budget, per-minute pacing from the provider's rate-limit headers, an explicit permission step before anything goes to a live provider, a result cache, and a visible usage summary.

Still to come: the proactive tutoring loop (Phase 03), handwriting and vision (04), scheduling, flashcards and mastery (05), backup and offline (06), and mock exams (07). See [PROACTIVE_STUDY_APP_MASTER_PLAN.md](PROACTIVE_STUDY_APP_MASTER_PLAN.md) §18.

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

## Try the Phase 02 workflow

1. `pnpm dev`, open http://127.0.0.1:5173.
2. **Profile → Import my context from an AI** (copy the prompt, paste the result), or **Tell the app about myself**. Review, then approve.
3. **Courses → Guided course setup.** Enter the course, the exam date and study windows, then drop in files. For a quick look without your own files, use *Load synthetic demo data* on the onboarding page.
4. Watch **Processing** on the course overview. In mock mode this finishes in seconds and the "AI" is a deterministic stand-in, so concept quality is only meaningful with a live provider.
5. Review **Concepts**, **Knowledge graph** and **Coverage**. Open a concept to see its sources, exam-relevance evidence and a personalized teaching context.

### Testing with your real course materials

Use a live provider (below) so concept extraction is real. Start with one lecture or one exam outline, not a whole course: a 30-slide deck uses roughly 20–40 requests and Groq's free tier allows about 8,000 tokens per minute, so large uploads take a few minutes and may pause for rate limits. Files stay on your device; only short excerpts (a few paragraphs per request) are sent after you allow it. Scanned pages and diagrams are listed as needing visual extraction rather than guessed at.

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
| `pnpm test:live` | **Optional** live Groq smoke test and synthetic-content evaluation; skipped unless explicitly enabled |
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

## Known limitations (Phase 02)

- No tutoring loop, planner, flashcards, mastery tracking, mock exams, backup/restore or PWA/offline shell yet.
- Scanned documents, handwriting and diagrams are detected and listed but not read (vision is Phase 04). Equations and tables are extracted as plain text and flagged.
- Legacy Office formats (.doc, .ppt), spreadsheets and archives are rejected with an explanation.
- The live Groq evaluation is small (about 20 requests over one synthetic economics course). It shows the pipeline works with the configured models; it is not a quality benchmark. In it, the first attempt at the connection-test diagnostic failed schema validation about half the time and was fixed by the single bounded repair request, and the model occasionally skipped an explicit "not examinable" line, which a deterministic scan now covers.
- Processing happens only while the app is open. Several open tabs share one processing queue through a Web Lock, but there is no background processing after the browser closes.
- The gateway rate limiter is in-memory, which suits one local process but not a public deployment (master plan §13.2).
- Concept extraction needs a live model to be useful: mock mode only recognises simple "X is …" sentences.

## Contributing and license

See [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md). Licensed under the [Apache License 2.0](LICENSE). Dependencies and any AI models you use keep their own licenses and terms.
