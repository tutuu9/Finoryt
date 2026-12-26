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
- `GET /api/v5/trade/fills-history` — last 3 months, `instType` required, cursor `after`=billId, 100/page, 10 req/2 s. Fields: instId, tradeId, ordId, billId, subType, side, fillPx, fillSz, fee (negative = charge), feeCcy, ts, fillTime, execType, tradeQuoteCcy.
- `GET /api/v5/asset/bills-history` — funding account bills **since 2021-02-01**, 1 req/s, `pagingType=2` (cursor by billId). Fields: billId, ccy, balChg, bal, type, notes, ts. Relevant types: 1 deposit, 2 withdrawal, 13 canceled withdrawal, 116/117 fiat (P2P) place/fulfill order, 130/131 transfers trading↔funding, 200 buy, 221 blockchain withdrawal fee, 272/273 convert buy/sell crypto/fiat, earn/staking/airdrop types (→ manual review).
- `GET /api/v5/asset/deposit-history`, `GET /api/v5/asset/withdrawal-history` — cursor `after`=ts (exclusive), 100/page, 6 req/s; withdrawals include `fee` and `feeCcy`; depth not stated.
- `GET /api/v5/asset/convert/history` — cursor by ts, 100/page; fields: tradeId, instId, side, fillPx, baseCcy, quoteCcy, fillBaseSz, fillQuoteSz, state, ts.
- `GET /api/v5/account/config` → `perm` (e.g. `read_only` or `read_only,withdraw,trade`) — `finoryt-sync` aborts unless exactly `read_only`.
- Errors that mean the key itself must be replaced (`KEY_REJECTED`): 50101, 50105, 50110, 50111, 50113, 50119, 50120. Source: error codes at <https://my.okx.com/docs-v5/en/>, checked 2026-12-22. Only keys with trade or withdraw permission expire after 14 days without use, so a read-only key does not.
- Signature: prehash `timestamp + METHOD + requestPath(incl. query) + body`, HMAC-SHA256, Base64; timestamp ISO-8601 UTC ms (±30 s; clock is aligned via `/api/v5/public/time`).

## API mapping (implemented: `packages/integrations/src/okx-eu/map.ts`, mapper 0.2.0)

Status: **verified-file** — field shapes and bill types checked against a real account's API sync on 2026-12-01 (FIN-001, #1; only the counts-only `structure.json`/`preview-summary.json` were inspected, no values copied).

Findings from the real-account check (2026-12-01):

- `fills-history` `subType` does not encode the direction: a spot **buy** came with `subType` 2. The mapper now takes the direction from `side` and treats `subType` 1/2 only as "ordinary trade".
- Fills carry extra fields not listed in the original notes (`fillIdxPx`, `fillPnl`, `feeRate`, `posSide`, `fillMarkPx`, `fillPxVol`, `fillPxUsd`, `fillMarkVol`, `fillFwdPx`, `clOrdId`, `tag`); a zero fee is `"0"`.
- Withdrawal `amt` **excludes** the network fee: the funding-bill debit (type 2) equals `amt + fee` for every withdrawal checked. The `FEE` leg assumption holds.
- `withdrawal-history` `wdId` is numeric-string; `from` is the sender id, `to` the address.
- The trading account also holds **perpetual futures** bills (`instType` FUTURES, bill type 2 trades with `pnl`/`fee`, type 8 funding fees with subTypes 173/174). These have no other source; they are mapped to `UNKNOWN` events with channel `DERIVATIVE` and classified as `DERIVATIVE` (outside poz. 36–45, see poland-rules R6).
- Fiat (PLN) top-ups appear only as funding bill type 1, not in `deposit-history`; they are skipped as before (a fiat deposit is not a taxable event, the PLN cost comes from the fill).
- Funding bill types 326/327 appeared with a zero balance change (skipped as such); their meaning is not documented.

Each operation has exactly one source dataset; the same operation in other datasets is skipped (counted in `skipped`):

| Operation | Source dataset | Event | Skipped elsewhere |
|---|---|---|---|
| Spot trade | `spot-fills` (subType 1/2, direction from `side`) | `TRADE/SPOT`: OUT = quote `fillSz × fillPx` (buy) or base `fillSz` (sell); IN = the other side, **gross**; `FEE` leg = absolute value of `fee` in `feeCcy` when `fee` < 0 | `trading-bills` (reconciliation only) |
| Fee rebate (`fee` > 0) | `spot-fills` | separate `REWARD/BONUS` → review | — |
| Other fill subtypes (e.g. 236 easy convert, liquidation) | `spot-fills` | `UNKNOWN`/`DERIVATIVE` → `DERIVATIVE` (excluded) | — |
| Convert | `convert-history` (`state = fullyFilled`) | `TRADE/CONVERT` | funding bills 200/272/273 within ±5 s on the same pair |
| Crypto deposit | `deposits` (state 1 or 2) | `TRANSFER_IN` | funding bill 1 |
| Crypto withdrawal | `withdrawals` (state 2) | `TRANSFER_OUT` + `FEE` leg (`fee`, `feeCcy`) — `amt` excludes the fee (verified 2026-12-01) | funding bills 2, 13, 221, 222 |
| Buy/convert bills without convert record | `funding-bills` 200/272/273 paired by identical `ts` (one debit + one credit) | `TRADE/CONVERT`; unpaired → `UNKNOWN` | — |
| Rewards: airdrops, staking/earn yield, referral, event rewards, gifts | `funding-bills` (credit) | `REWARD` → review | — |
| P2P orders 116/117/118 | `funding-bills` | `UNKNOWN/P2P` → review (fiat side comes from bank evidence) | — |
| Internal moves (trading↔funding, sub-accounts, earn subscription/redemption, collateral) | `funding-bills` | none | — |
| Any other bill type | `funding-bills` | `UNKNOWN` → review | — |
| Derivatives (FUTURES / SWAP / OPTION / MARGIN): P&L, funding fees | `trading-bills` (non-zero `balChg`) | `UNKNOWN` → review | — |

Rows with missing or non-string fields are reported in `issues`, never dropped. `finoryt-sync okx-preview --dir <out>/okx-eu` writes `mapped-events.jsonl` (private) and a counts-only `preview-summary.json`.

## Known gaps

- Funding export format not documented.
- App exports limited to 12 months; use web.
- Two help articles disagree on the earliest date (2021-01-28 vs February 2021).

## Mapper 0.3.0 (2026-12-03, from a real account, counts only)

- Fiat (PLN) deposits and withdrawals appear only as funding bills type 1/2 — the deposit/withdrawal history endpoints cover crypto only. They now become `FIAT_DEPOSIT`/`FIAT_WITHDRAWAL`.
- Funding bills type 326/327 ("Data migration out/in") are OKX-internal balance moves → skipped.
- Deposit `state` 11 seen on a deposit that never reached the balance → skipped (not credited).
- Each sync re-maps all stored raw records, so mapper fixes reach older history; rule-made review items are re-classified, user decisions are kept.

## Public daily prices

Used for the [portfolio value](../finance.md#prices) only, never for tax. Implemented in `packages/integrations/src/okx-eu/candles.ts`. No account, key or signature is involved. Checked 2026-12-24 in the official documentation (<https://my.okx.com/docs-v5/en/>, "GET / Candlesticks history") and against live public data.

- `GET /api/v5/market/history-candles` on `eea.okx.com`, 20 requests per 2 s by IP. The client keeps 110 ms between requests.
- `bar=1Dutc` gives days that start at 00:00 UTC. `after` returns records earlier than a timestamp, newest first, at most 300 per page. The last field is `1` for a completed day. Unfinished days are ignored.
- An unknown pair returns HTTP 200 with code `51001`.
- Pairs against EUR exist since late 2023 only (BTC-EUR since 2023-11-21), pairs such as BTC-USDT since before 2019. The update asks for EUR first and fills earlier days from USDC and USDT. Those need a price of the stablecoin on the same days.
- The update covers the days from the first operation with a coin until yesterday, or until the coin was gone. It works for at most 20 seconds, because the web proxy ends a request after 30. The next update continues with the coins that are left.
