# Stage 0–1: Research leftovers & Core Foundation

## FIN-001 Verify real export structures (OKX EU, Bybit EU, Revolut, ZEN)

`stage:0` `area:integration` `type:research` **P0** · deps: —

- [ ] Headers, delimiter, decimal separator, date format and timezone recorded per export in `docs/integrations/*` with status `verified-file`
- [ ] Row types present listed (buy, sell, convert, fee asset, deposit, withdrawal, P2P, earn)
- [ ] Synthetic fixture per export committed; no real values in repo
- [ ] First-adapter choice confirmed or switched

## FIN-002 Send advisor questions and record answers

`stage:0` `area:docs` `type:research` **P1** · deps: —

- [ ] Questions in `docs/tax/advisor-questions.md` answered with provisions/interpretations
- [ ] Rules and fixtures updated accordingly

## FIN-003 Verify PIT-38 form for tax year 2026

`stage:0` `area:tax-engine` `type:research` **P0** · deps: MF publication

- [ ] Form version, field numbers 36–45 equivalents and brochure checked
- [ ] `pit-38-fields.md` and `PL-2026-v1` metadata updated, status `supported`

## FIN-010 Monorepo skeleton

`stage:1` `area:infra` **P0** · deps: —

- [ ] pnpm workspaces, TS strict, ESLint (incl. import boundaries & no-number-for-money), Prettier
- [ ] `pnpm lint`, `typecheck`, `test`, `build` work from root

## FIN-011 API + worker + DB baseline

`stage:1` `area:api` **P0** · deps: FIN-010

- [ ] NestJS app with health endpoint, Prisma + first migration, pg-boss worker entry point
- [ ] Testcontainers integration test runs in CI

## FIN-012 Web baseline with i18n and themes

`stage:1` `area:web` **P0** · deps: FIN-010

- [ ] Next.js + Tailwind + shadcn/ui; next-intl PL/EN with browser detection, manual switch, persisted choice
- [ ] Light/dark/system theme

## FIN-013 Authentication and first-run setup

`stage:1` `area:security` **P0** · deps: FIN-011

- [ ] Owner account created via one-time setup token; registration disabled by default
- [ ] HttpOnly sessions, CSRF, login rate limit; tests for session expiry

## FIN-014 Docker Compose and CI

`stage:1` `area:infra` **P0** · deps: FIN-011, FIN-012

- [ ] `docker compose up -d` starts db, api, worker, web with health checks and volumes
- [ ] `ci` workflow (lint, typecheck, tests, build), Dependabot, license check
