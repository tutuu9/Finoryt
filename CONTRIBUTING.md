# Contributing to Finoryt

Thanks for your interest! Finoryt is in the **Research & Architecture** stage; the most valuable contributions right now are corrections to the specification, verified information about export formats, and review of the Polish tax rules.

## Ground rules

- **Language:** code, comments, docs, commits, branches, issues and PRs in English. UI strings are localized (PL/EN).
- **No real data.** Never commit real statements, screenshots with real balances, API keys, IBANs, names or e-mails. Fixtures must be synthetic (`tests/fixtures/synthetic/`). If you share a format, share column headers and *invented* values.
- **Cite sources.** Any claim about tax law, a form field, an API or an export format needs a link to an official source and the date you checked it. Mark the status: `confirmed-docs`, `verified-file`, or `unconfirmed`.
- **Money is Decimal.** JavaScript `number` is never used for amounts or quantities.

## Workflow

1. Open an issue (or comment on an existing one) before larger changes.
2. Branch from `main`: `feat/…`, `fix/…`, `docs/…`, `chore/…`.
3. Use [Conventional Commits](https://www.conventionalcommits.org/): `feat(tax-engine): add carry-forward of excess costs`.
4. Add or update tests for behaviour you change; update the relevant doc/ADR.
5. Format changed code with `pnpm format <paths>` and verify formatting with `pnpm format:check <paths>`. Run `pnpm lint`, `pnpm typecheck`, `pnpm test` and `pnpm build` from the repository root. Docker is required for the PostgreSQL tests.
6. Open a PR using the template. Describe what you verified and what you could not.

## Adding an exchange or bank adapter

Follow the checklist in [docs/integrations/README.md](docs/integrations/README.md): official export docs, formats, timezones, history limits, synthetic fixture, known gaps.

## Code of Conduct

This project follows the [Contributor Covenant](CODE_OF_CONDUCT.md).
