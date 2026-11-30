# Finoryt

**Your money. Your data. Your control.**

Finoryt is an open-source, self-hosted assistant for preparing the **virtual currency (crypto) part of the Polish PIT-38 tax return**, used primarily from **Telegram** (chat bot + Mini App, see [ADR-0011](docs/adr/0011-telegram-primary-interface.md)). You import official statements from exchanges and banks, reconcile operations, fill gaps manually, and get the PIT-38 amounts for the selected tax year — ready to be typed into [Twój e-PIT](https://www.podatki.gov.pl/twoj-e-pit/) by you.

> **Status: Research & Architecture.** There is no application code yet. This repository currently contains the specification that the implementation will follow. See [docs/README.md](docs/README.md).
>
> **Not tax advice.** Finoryt produces a *preliminary calculation* with an explanation of every amount. It does not file anything on your behalf. Rules marked as uncertain must be reviewed by a Polish tax advisor (*doradca podatkowy*).

## Scope

| In scope | Out of scope |
|---|---|
| PIT-38 part E/F for virtual currencies (art. 30b ust. 1a ustawy o PIT) | Stocks, ETFs, dividends, PIT-8C reconciliation (XTB etc.) |
| Imports: Bybit EU, OKX EU, MEXC (file first, read-only API later) | Budgets, subscriptions, net-worth analytics |
| Payment evidence: Revolut Personal, ZEN.COM Personal statements | Filing the return, any write access to exchanges or banks |
| NBP mid exchange rates (art. 11a) | Business crypto activity (PIT-B) |
| Tax calendar and reminders | Seed phrases, private keys, third-party passwords |

## Supported tax years (planned)

| Tax year | Form | Status |
|---|---|---|
| 2025 | PIT-38(18) | Reference year — field numbers verified against the official MF brochure |
| 2026 | not yet published | Primary target — provisional mapping until MF publishes the form |
| 2027 | — | Rule-set versioning designed for it; no rules yet |

Details: [docs/tax/pit-38-fields.md](docs/tax/pit-38-fields.md).

## Planned stack

Node.js LTS · TypeScript · NestJS · PostgreSQL · Prisma · Next.js · Tailwind · shadcn/ui · next-intl (PL/EN) · pnpm workspaces · Docker Compose · GitHub Actions. Rationale: [docs/adr](docs/adr).

## Self-hosting

See [docs/self-hosting.md](docs/self-hosting.md): `docker compose up -d --build` on a VPS with a domain (automatic HTTPS).

## Development

Requirements: Node.js 24+, pnpm 11, Docker (for the local database and integration tests).

```powershell
pnpm install
pnpm build
pnpm test
```

Packages: `shared`, `tax-engine`, `ledger`, `integrations`, `database` (Prisma 7); app: `apps/api` (NestJS 12 + pg-boss worker) — see [apps/api/README.md](apps/api/README.md).

## Privacy

Self-hosted, no mandatory telemetry, no third-party services required. Real statements, keys and account numbers must never be committed — tests and demos use synthetic data only. See [SECURITY.md](SECURITY.md).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Code, docs, commits and issues are in English.

## License

[MIT](LICENSE)
