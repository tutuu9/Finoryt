# First adapter and end-to-end implementation order

Decision: [ADR-0010](adr/0010-api-first-exchanges.md) — exchanges via read-only API first; banks and file formats later.

## Choice: **OKX EU via API**

| Criterion | OKX EU API | Bybit EU Tax API | MEXC API |
|---|---|---|---|
| History depth | funding bills since 2021-02-01; fills 3 months + quarterly archives since 2021 | 60-day report windows; depth not stated | trades: last month only |
| Trades with fees | fills: `fillSz`, `fillPx`, `fee`, `feeCcy` | Spot trade report: ExecValue, TradingFee, FeeToken | `commission`, `commissionAsset` |
| Convert | `asset/convert/history` + bill types 272/273 | **not available** | dust conversion only |
| Read-only verification | `account/config → perm` (enforced) | not possible | not possible |
| Format | JSON | ORC files (needs conversion) | JSON |

## Status of integrations (2026-11-29)

`packages/integrations` contains the clients and `finoryt-sync` CLI (raw download only). Tests run on faked HTTP. **Not yet run against real accounts** — waiting for read-only keys.

## Implementation order for the first end-to-end scenario

1. ✅ `integrations`: OKX EU, Bybit EU, MEXC read-only clients + CLI.
2. Run the CLI on real accounts (by the maintainer) → share `structure.json` → synthetic fixtures + field mapping per dataset.
3. `shared`: Decimal/Money types, Europe/Warsaw date utils.
4. `tax-engine/poland`: annual calculation + rule sets + reference tests.
5. `integrations/nbp`: rate selection + cache.
6. `ledger`: OKX raw records → events (fills, convert, deposits, withdrawals, funding bills), idempotency by `billId` / `tradeId` / `depId` / `wdId`.
7. `database` + `apps/api`: encrypted credential storage, sync jobs, events, review, calculate, snapshot, CSV export.
8. `apps/web` + Docker Compose + Playwright E2E.

## Data needed before a step can be verified

| Step | Required | Have it? |
|---|---|---|
| OKX mapping | `structure.json` from a real sync; one archive quarter to see the compressed CSV format | pending (keys) |
| Bybit EU mapping | `structure.json` after ORC conversion; confirmation which report types return data | pending (keys) |
| MEXC mapping | `structure.json` | pending (keys) |
| 2026 field numbers | PIT-38 form for 2026 | expected ~Dec 2026 |
| Fees in crypto, stablecoins | Advisor answers | open |
| Carry-forward | Filed 2025 PIT-38 poz. 40 value | user (never committed) |
