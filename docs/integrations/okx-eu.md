# OKX EU (myOKX)

Checked 2026-11-29. Real export: **pending file verification**.

## Official entry points

- Download statements: <https://www.okx.com/help/how-do-i-download-my-statements> (article updated 2026-10-16; canonical en-eu)
- Order/position/trading history: <https://www.okx.com/help/how-to-check-download-order-history-position-history-and-trading-history> (updated 2026-08-05)
- API v5: <https://www.okx.com/docs-v5/en/>

## File exports (confirmed-docs)

| Export | Where | Fields (as documented) | Format | Period |
|---|---|---|---|---|
| Trading history (fills / balance changes) | Assets → Order center | User ID, Order ID, Time, Trade Type, Symbol, Action, Amount, Filled Price, PnL, Fee, Fee Unit, Position Change, Balance Change, Balance | CSV / PDF | download from 2021-01-28 (another article: Feb 2021); view 90 days–1 year; time-zone chosen in export settings |
| Order history | Order center | Order ID, Order Time, Instrument, Symbol, Lvg, Side, Order Type, Order Amount, Filled Amount, Order Price, Avg. Filled Price, PNL, Fee, Fee Unit, Status, Bot ID | CSV / PDF | from 2021-01-28; T+1 |
| Funding history | Assets | deposits, withdrawals, P2P ("Place an order" = P2P sell, "Fulfill an order" = P2P buy), transfers | not named | from 2021-02-01 |
| Deposit/withdrawal history | Assets | UID, account type, crypto, address, network, TXID, amount, status | not stated | — |
| Account statement | Assets | monthly (12 months) or custom (past 2 years, UTC cut-off) | not stated | — |

**Order vs fill:** an order can have several fills. Tax events are built from **trading history** rows (fills); order history is context only. Trading history does not distinguish API vs manual orders.

## API v5 (confirmed-docs, partial)

- EU accounts (my.okx.com) must use **`eea.okx.com`**; `openapi.okx.com` does not work for them.
- Auth: `OK-ACCESS-KEY`, `OK-ACCESS-SIGN`, `OK-ACCESS-TIMESTAMP` (ISO-8601 UTC ms, ±30 s), `OK-ACCESS-PASSPHRASE`. Permission **Read** only.
- `GET /api/v5/account/bills-archive` — last 3 months, 100/page, 5 req/2 s.
- `POST|GET /api/v5/account/bills-history-archive` — since 2021-02-01 by year+quarter (excl. current quarter), apply 12 req/day, link valid 5.5 h.
- Fills history, deposit/withdrawal history and convert history: **not verified**.

## Mapping (draft)

| Raw (trading history) | Event | Classification |
|---|---|---|
| Spot buy, quote = fiat | TRADE (fiat out, crypto in, fee) | acquisition cost |
| Spot sell, quote = fiat | TRADE (crypto out, fiat in, fee) | revenue + disposal cost |
| Spot, quote = crypto/stablecoin | TRADE crypto↔crypto | review (asset qualification) |
| Convert (if present as Trade Type) | TRADE | as above |
| Funding: deposit/withdraw crypto | TRANSFER candidate | non-taxable |
| Funding: P2P | TRADE channel=P2P | acquisition / revenue |
| Earn / rewards / futures | — | manual review |

Fee handling: `Fee` + `Fee Unit` per fill. If the fee unit is fiat → cost. If crypto → review (see tax rules §Fees). `Balance Change` is used to detect whether the fee is already netted.

## Known gaps

- Funding export format not documented.
- App exports limited to 12 months; use web.
- Two help articles disagree on the earliest date (2021-01-28 vs February 2021).
