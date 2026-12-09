# Contributing

Thanks for helping. This project is early. Please read [PROACTIVE_STUDY_APP_MASTER_PLAN.md](PROACTIVE_STUDY_APP_MASTER_PLAN.md) and [docs/architecture.md](docs/architecture.md) before larger changes.

## Setup

```bash
corepack enable
pnpm install
pnpm dev
```

Everything works in mock mode without credentials.

## Before opening a pull request

```bash
pnpm typecheck && pnpm lint && pnpm test && pnpm test:e2e && pnpm check:bundle
```

CI runs the same checks with the mock provider.

## Ground rules

- **No mandatory paid services, hosted databases, accounts, analytics or telemetry.** Discuss any new external service in an issue first.
- **Keep secrets server-side.** Provider SDKs, keys and system prompts belong in `apps/gateway` and `packages/prompts`. The web app must not import them (ESLint enforces this).
- **Validate at boundaries.** New records get a Zod schema in `packages/core`. New AI operations get strict request and output schemas and an entry in `apps/gateway/src/operations`.
- **Deterministic logic for decisions.** Scoring, state transitions and scheduling are code. Models produce content and suggestions, which code validates.
- **Never weaken validation or security controls to make a test pass.**
- **Migrations are append-only.** Never edit a released entry in `MIGRATIONS`, and never delete user data when a migration fails.
- **Synthetic data only.** Never commit real student notes, profiles or credentials. Label fixtures as synthetic.
- **Render text safely.** No `dangerouslySetInnerHTML` and no raw HTML from imported or generated content.
- **Be honest in the UI.** Unbuilt features are labelled upcoming. Never fabricate readiness percentages or mastery statistics.
- Keep changes focused, add meaningful tests, and update the docs when behaviour changes.

## Commit messages

Use short, imperative subjects ("Add exam repository"), with a body explaining *why* when it isn't obvious.

## License

By contributing you agree that your contributions are licensed under the [Apache License 2.0](LICENSE).
