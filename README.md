# Finoryt

**Your money. Your data. Your control.**

Finoryt is an open-source, self-hosted assistant for preparing the **virtual currency (crypto) part of the Polish PIT-38 tax return**. It is used primarily from the [Telegram bot and Mini App](docs/adr/0011-telegram-primary-interface.md); the same web app also works in a regular browser. You can sync OKX EU, Bybit EU and MEXC, review operations, enter missing operations, and export a preliminary PIT-38 summary and details as CSV.

> **Status: In development.** Finoryt is available for self-hosted testing. Follow progress in the [roadmap tracker](https://github.com/tutuu9/Finoryt/issues/53).
>
> **Not tax advice.** Finoryt produces a *preliminary calculation* with an explanation of every amount. It does not file anything on your behalf. Rules marked as uncertain must be reviewed by a Polish tax advisor (*doradca podatkowy*).

## Scope

| In scope | Out of scope |
|---|---|
| PIT-38 part E/F for virtual currencies (art. 30b ust. 1a ustawy o PIT) | Stocks, ETFs, dividends, PIT-8C reconciliation (XTB etc.) |
| Exchange imports: OKX EU, Bybit EU, MEXC (read-only); manual operation entry | Budgets, subscriptions, net-worth analytics |
| Payment evidence: Revolut Personal, ZEN.COM Personal statements; review queue, PIT-38 summary and CSV export | Filing the return, any write access to exchanges or banks |
| NBP mid exchange rates (art. 11a) | Business crypto activity (PIT-B) |
| Tax calendar and reminders | Seed phrases, private keys, third-party passwords |

## Supported tax years (planned)

| Tax year | Form | Status |
|---|---|---|
| 2025 | PIT-38(18) | Reference year — field numbers and labels verified against the official form |
| 2026 | PIT-38(18) | Primary target — Finoryt rule set is provisional |
| 2027 | — | Rule-set versioning designed for it; no rules yet |

Details: [docs/tax/pit-38-fields.md](docs/tax/pit-38-fields.md).

## Stack

Node.js · TypeScript · NestJS · PostgreSQL · Prisma · Next.js · Tailwind · next-intl (PL/EN) · pnpm workspaces · Docker Compose · GitHub Actions. See the [architecture decisions](docs/adr).

## Source coverage

| Source | Available now | Verification and gaps |
|---|---|---|
| [OKX EU](docs/integrations/okx-eu.md) | Read-only sync in the app. Older trading bills can be downloaded with the CLI. | Mapping checked against the structure of a real-account sync. Spot fills cover the last three months. Quarterly archive imports and P2P payment matching are pending. |
| [Bybit EU](docs/integrations/bybit-eu.md) | Read-only sync in the app (Tax API reports). CLI download is also available. | Mapping tested with synthetic data based on the official documentation; the trade report was also checked against the structure of a real export. The Tax API has no convert or swap report. |
| [MEXC](docs/integrations/mexc.md) | Read-only sync of recent activity in the app. | Mapping follows the official documentation and has not been checked on a real account. The API returns spot trades for the last month only, so Finoryt syncs MEXC every day unless you turn automatic sync off. The exchange's web export provides history from October 2024 onward; importing it is pending. |
| [Revolut Personal](docs/integrations/revolut.md), [ZEN.COM Personal](docs/integrations/zen.md) | Statement import for payment evidence is planned. | Statement formats await verification on real files. |
| [NBP](docs/integrations/nbp.md) | Table A exchange rates for tax calculations. | Rate selection was checked against live EUR data. Missing rates make a calculation preliminary. |

The PIT-38 summary shows which days of the tax year each exchange account covers and what is missing. Accounts with a stored key are synced automatically: MEXC daily, OKX EU and Bybit EU weekly.

See the [integration CLI guide](packages/integrations/README.md) for private local downloads. Operations that need manual review, such as unsupported product types, can keep a calculation preliminary.

## Self-hosting

See [docs/self-hosting.md](docs/self-hosting.md): `docker compose up -d --build` on a VPS with a domain (automatic HTTPS).

## Development

Requirements: Node.js 24+, pnpm 11, Docker (for the local database and integration tests).

```powershell
pnpm install
pnpm build
pnpm test
```

The workspace includes `shared`, `tax-engine`, `ledger`, `integrations` and `database` (Prisma 7). See the [API, worker and bot guide](apps/api/README.md) and the [web and Mini App guide](apps/web/README.md).

## Privacy

Self-hosted, no mandatory telemetry, no third-party services required. Real statements, keys and account numbers must never be committed — tests and demos use synthetic data only. See [SECURITY.md](SECURITY.md).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Code, docs, commits and issues are in English.

## License

[MIT](LICENSE)
