# First adapter and end-to-end implementation order

## Choice: **OKX EU — Trading history CSV** (provisional, confirm on the real file)

| Criterion | OKX EU trading history | Bybit EU | MEXC |
|---|---|---|---|
| Official column list | yes (help article) | Tax API fields yes; UI export no | no for Spot |
| File format | CSV (documented) | UI: unknown; API: ORC | Excel/PDF (Futures), Spot unknown |
| History depth | from 2021 | 60-day API windows; UI ~12 months (unconfirmed) | from 2024-10-01 only |
| Fees | Fee + Fee Unit per fill | TradingFee + FeeToken | unknown |
| Timezone | selectable in export | UTC ms | not stated |
| User has a real file | yes | yes | no |

Fallback: if the real OKX file deviates strongly or lacks fill-level data, start with **Bybit EU** UI export (once its columns are verified) — the Tax API ORC route is deferred because of the missing JS ORC reader.

## Implementation order for the first end-to-end scenario

1. `shared`: Decimal/Money types, Europe/Warsaw date utils.
2. `tax-engine/poland`: pure annual calculation + rule sets `PL-2025-v1`, `PL-2026-v1` + all reference tests (no DB).
3. `integrations/nbp`: rate selection + client + cache interface (unit tests with recorded synthetic responses).
4. `ledger`: event model, classification rules for BUY/SELL/EXCHANGE/TRANSFER/DEPOSIT, idempotency keys.
5. `importers` + `integrations/okx-eu`: parse synthetic fixture → raw records → events; import report.
6. `database` + `apps/api`: schema, import endpoint, events, review, calculate, snapshot, CSV export.
7. `apps/web`: tax year overview, import, events, review, PIT-38 summary (PL/EN).
8. Docker Compose + Playwright E2E of the scenario.

## Data needed before a step can be verified

| Step | Required | Have it? |
|---|---|---|
| OKX adapter | Real trading-history export header + sample of row types (buy, sell, fee in crypto, convert if present), date format, chosen timezone | user to provide (structure only) |
| OKX funding/deposits | Funding history export structure | user to provide |
| Bybit EU adapter | UI Data Export structure for EU account; which report types appear | user to provide |
| Revolut matching | Excel statement columns; how exchange transfers are labeled | user to provide |
| ZEN matching | CSV columns, delimiter, decimal separator, fee rows | user to provide |
| MEXC adapter | Any Spot/Funding export | not available |
| 2026 field numbers | PIT-38 form for 2026 published by MF | expected ~Dec 2026 |
| Fee in crypto, stablecoins, card payments | Advisor answers ([tax/advisor-questions.md](tax/advisor-questions.md)) | open |
| Carry-forward | User's filed 2025 PIT-38 poz. 40 value | user to provide (never committed) |
