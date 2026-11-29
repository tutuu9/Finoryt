# AGENTS.md — instructions for AI coding agents (Codex, Claude Code, others)

## Project

Finoryt: self-hosted assistant for the crypto (virtual currency) part of the Polish PIT-38. Current stage and specs: `docs/README.md`. Read `docs/scope.md`, `docs/architecture/overview.md` and the relevant ADRs before changing anything.

## Hard rules

1. **No real personal or financial data** in the repo, prompts to external services, test fixtures, screenshots or logs. Synthetic data only (`tests/fixtures/synthetic/`). Real user exports live outside the repo (e.g. `../Finoryt-private/`) and must never be copied in — derive synthetic fixtures from their *structure* only.
2. **Money and quantities use Decimal** (`decimal.js` / Prisma `Decimal`, PostgreSQL `numeric`). Never JavaScript `number` for amounts. Rounding only where the form rules say so (`docs/tax/pit-38-fields.md`).
3. **Integrations are read-only.** Never implement order placement, transfers, withdrawals, or requests for seed phrases / private keys / third-party passwords.
4. **Tax rules require sources.** Any change in `packages/tax-engine` must reference an official source (ISAP, podatki.gov.pl, MF brochure/interpretation) in code comments or `docs/tax/*`, with a test fixture showing expected values.
5. **Do not invent form field numbers** for a year whose form is not verified; use the rule-set status mechanism (`docs/tax/rule-versioning.md`).
6. **Backend ownership checks** on every read/write of user data, including jobs and exports.

## Conventions

- English for code, comments, docs, commits, issues, PRs. UI strings via i18n (PL/EN); official PIT-38 field names stay in Polish in both locales.
- Conventional Commits. No AI attribution trailers in commits or PRs.
- pnpm workspaces; TypeScript strict.
- Small, verifiable steps; update docs/ADRs together with behaviour changes.
- Report which commands you actually ran (lint, typecheck, test, build) and what you could not verify.
