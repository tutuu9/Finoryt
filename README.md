# Finoryt

**Self-hosted personal finances and Polish crypto tax preparation.**

Open **Accounts & imports** to add a source and preview a statement. Open **Personal finances** for the monthly report, CSV, wallet balances, activity, local questions, plans and saved scenarios, and for the value history and returns of your investments. Start with the [synthetic walkthrough and exact formats](docs/finance.md). Read the [architecture audit](ARCHITECTURE.md) and [delivery stages](TASKS.md) before upgrading.

The tax module prepares the **virtual currency (crypto) part of the Polish PIT-38 tax return**. It is used primarily from the [Telegram bot and Mini App](docs/adr/0011-telegram-primary-interface.md); the same web app also works in a regular browser. You can sync OKX EU, Bybit EU and MEXC, review operations, enter missing operations, and export a preliminary PIT-38 summary and details as CSV.

> **Status: In development.** Finoryt is available for self-hosted testing. Follow progress in the [roadmap tracker](https://github.com/tutuu9/Finoryt/issues/53).
>
> **Not tax advice.** Finoryt produces a *preliminary calculation* with an explanation of every amount. It does not file anything on your behalf. Rules marked as uncertain must be reviewed by a Polish tax advisor (*doradca podatkowy*).

## Scope

| In scope | Out of scope |
|---|---|
| PIT-38 part E/F for virtual currencies (art. 30b ust. 1a ustawy o PIT) | Securities tax, dividends and PIT-8C reconciliation |
| Exchange imports: OKX EU, Bybit EU, MEXC (read-only); manual operation entry | Automated payments or trades |
| Statements for Revolut, ZEN, mBank, XTB and Trading 212 using supported columns | Filing the return, any write access to exchanges or banks |
| NBP mid exchange rates (art. 11a) | Business crypto activity (PIT-B) |
| Stocks, ETFs, spending, goals, subscriptions and saved scenarios | A price service for shares and funds, net-worth totals |
| Comparison with stated balances, value history and returns of the investments | Investment advice |
| Tax calendar, review, reports and reminders | Seed phrases, private keys, third-party passwords |

## Tax module status

| Tax year | Form | Status |
|---|---|---|
| 2025 | PIT-38(18) | Reference year — field numbers and labels verified against the official form |
| 2026 | Unverified | Provisional calculation with no field numbers |
| 2027 | — | Rule-set versioning designed for it; no rules yet |

Details: [docs/tax/pit-38-fields.md](docs/tax/pit-38-fields.md).

## Stack

Node.js · TypeScript · NestJS · PostgreSQL · Prisma · Next.js · Tailwind · next-intl (PL/EN) · pnpm workspaces · Docker Compose · GitHub Actions. See the [architecture decisions](docs/adr).

## Source coverage

| Source | Available now | Verification and gaps |
|---|---|---|
| [OKX EU](docs/integrations/okx-eu.md) | Read-only sync in the app. Older trading bills can be downloaded with the CLI. | Mapping checked against the structure of a real-account sync. Spot fills cover the last three months. Quarterly archive imports and P2P payment matching are pending. |
| [Bybit EU](docs/integrations/bybit-eu.md) | Read-only sync in the app (Tax API reports). CLI download is also available. | Mapping tested with synthetic data based on the official documentation; the trade report was also checked against the structure of a real export. The Tax API has no convert or swap report. |
| [MEXC](docs/integrations/mexc.md) | Read-only sync of recent activity in the app. | Mapping follows the official documentation and has not been checked on a real account. The API returns spot trades for the last month only, so Finoryt syncs MEXC every day unless you turn automatic sync off. Selected trade and network history files can supplement API results. |
| Revolut, ZEN, mBank | CSV/XLSX statements with selected English and Polish headers, bank preambles and optional currency input | Synthetic coverage only. ZEN personal headers remain provisional. No bank API. |
| XTB, Trading 212 | xStation cash operations, Trading 212 activity and existing templates. Trading 212 read-only positions and paged executions | No XTB API or live Trading 212 verification. Selected non-cash corporate actions require explicit quantities. |
| Exchange files | Selected OKX, Bybit and MEXC spot histories and explicit network movements, plus existing templates | [Accepted headers and examples](docs/finance.md). Global Bybit headers still need EU confirmation. |
| [Public OKX EU prices](docs/integrations/okx-eu.md#public-daily-prices) | Daily closing prices of coins for the portfolio value, downloaded only on request. | No prices of shares and funds: use your own trades, entered values, CSV files or Trading 212 positions. |
| [NBP](docs/integrations/nbp.md) | Table A exchange rates for tax calculations and portfolio values. | Rate selection was checked against live EUR data. Missing rates make a calculation preliminary. |

Upload the unchanged CSV or XLSX in Accounts & imports. Set any missing currency or timezone offset before previewing. The [synthetic examples](tests/fixtures/synthetic/exports/) cover all eight account types. In Personal finances → Activity, review [automatic transfer matches](docs/finance.md#transfer-reconciliation), confirm a pair or reject a suggestion. The report retains both wallet movements and separate fees. In Personal finances → Reconcile, review [different IDs, split transfers and FX](docs/finance.md#group-reconciliation). Only the selected copy of a confirmed exchange duplicate enters future PIT-38 calculations. The original classification history stays intact. [Broker action examples](docs/finance.md#broker-actions) cover quantity changes without adding cash. [Stated balances](docs/finance.md#stated-balances) show whether the imported history is complete, and [Portfolio](docs/finance.md#portfolio-value-and-returns) explains prices, TWR and MWR.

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

Local plans, chat and categorization require no third-party AI service. Provider sync, NBP and optional Telegram use their respective networks. Updating crypto prices sends coin symbols and dates to the public OKX EU API, and only when you ask for it. See [encrypted backup and erasure](docs/self-hosting.md#backups-and-updates). Real statements, keys and account numbers must never be committed — tests and demos use synthetic data only. See [SECURITY.md](SECURITY.md).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Code, docs, commits and issues are in English.

## License

[MIT](LICENSE)
