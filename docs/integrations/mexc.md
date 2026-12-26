# MEXC

Checked 2026-11-29; API section re-checked 2026-12-22. Real export: **not available** (user has none yet). No real account has been synced.

## Official entry points

- Account Data Export (article dated 2026-07-07): <https://www.mexc.com/learn/article/how-to-use-mexcs-account-data-export-function/1>
- Spot API v3: <https://mexcdevelop.github.io/apidocs/spot_v3_en/>
- User Agreement (updated 2026-11-12): <https://www.mexc.com/terms>

## File export (confirmed-docs)

- Help Center → Self-Services → **Account Data Export**.
- Types: Futures (position, order, trade history, capital flow, statement, copy-trade), **Spot**, **Funding History**, **Fiat**, **Earn**, Sub-account. P2P not listed; "MEXC does not currently support exporting other types of data".
- Format: Futures = Excel or PDF (optional Excel encryption). Spot/Funding format: **unconfirmed**.
- Period: up to 3 years per report; data available **from 2024-10-01**; older data unavailable via export.
- Limit: 10 exports per calendar month per type (Spot, Futures, Funding). Download link valid 7 days.
- Timezone: not stated.

## API (confirmed-docs, partial)

Base `https://api.mexc.com`. Per-endpoint scopes (e.g. `SPOT_ACCOUNT_READ`, `SPOT_WITHDRAW_READ`). `GET /api/v3/myTrades` — **last 1 month only**, one symbol per request, at most 100 rows; deposit/withdraw history — "90 days at most". Keys without IP binding expire after 90 days. Limits: 500 weight / 10 s per IP and per UID.

**Implication:** API is not a full-history source — file export is primary, API only for ongoing sync.

## API mapping (implemented: `packages/integrations/src/mexc/map.ts`, mapper 0.1.0)

Status: **confirmed-docs, not verified on a real account** (#27). Fields checked at <https://mexcdevelop.github.io/apidocs/spot_v3_en/> on 2026-12-22. Timestamps are UNIX ms, read as UTC. Each dataset is the only source for its operation.

| Dataset | Event | Notes |
|---|---|---|
| `spot-trades` (`myTrades`) | `TRADE`/SPOT: buy = quote out (`quoteQty`), base in (`qty`); sell = reverse; `commission` in `commissionAsset` as FEE leg | The side comes from `isBuyer`. Negative `commission` → separate `REWARD`/BONUS (rebate). `isSelfTrade` → `UNKNOWN`. `quoteQty` more than 1% away from `price × qty` → `UNKNOWN` for manual entry |
| `symbols` (`exchangeInfo`) | none | Base and quote asset of every traded symbol; a trade only carries `BTCEUR` |
| `deposits` | `TRANSFER_IN`/NETWORK (`FIAT_DEPOSIT` for fiat), `amount` of `coin` at `insertTime` | Only status 5 (SUCCESS) and 12 (COMPLETED). Key: `txId:coin:amount`, because a deposit has no id |
| `withdrawals` | `TRANSFER_OUT`/NETWORK (`FIAT_WITHDRAWAL` for fiat), `transactionFee` as FEE leg, at `applyTime` | Only status 7 (SUCCESS). `transferType` 1 (inside MEXC) gets a note, because the recipient may be another person |
| `dust-convert` | `TRADE`/CONVERT per converted asset: asset out, MX in | |

Records with an unexpected status, a missing field or an unknown symbol are kept as raw records and reported as issues; they are never dropped silently.

**Unconfirmed** (the docs are silent or contradict themselves; check on the first real sync):

- The trade side: the example shows `isBuyer`, the field table lists `isBuyerMaker`. Without `isBuyer` the record is reported as an issue, not guessed.
- Meaning of `qty`, `quoteQty` and `commission`, and the sign of `commission`. Assumed: base quantity, quote amount, positive = fee paid.
- Whether a withdrawal `amount` includes the fee. Assumed: it does not.
- Whether the MX amount of a dust conversion is before or after its fee.
- Whether "90 days at most" limits one query or the depth of the history (see below).

### In-app sync (adapter 0.2.0)

- **Trades: the last 30 days.** A longer pause between syncs loses trades for good, so the [automatic sync](../../apps/api/README.md#automatic-sync) runs every day. If you turn it off, sync at least once a month. The completeness panel shows the days that are not covered.
- `myTrades` needs a symbol. Finoryt asks for every listed pair of each asset found in the balances, deposits, withdrawals or earlier syncs. An asset bought and completely sold between two syncs can be missing.
- Deposits and withdrawals are read in 89-day windows, newest first. If MEXC refuses an older window, the sync reports a source limitation; a failure of the newest window makes the run `PARTIAL`. A window that returns 1000 rows is split, because there is no cursor.
- Every sync re-reads the last 89 days of deposits and withdrawals, because their status changes after they are created.
- Balances are only used to find symbols and are not stored.

### Rejected keys

These answers mean that the key itself must be replaced, so the run fails with `KEY_REJECTED`: 401 (no authority), 602 and 700002 (signature), 10072 (invalid access key), 700001 (key format), 700006 (IP address not in the white list), 700007 (no permission). Source: error code table at <https://mexcdevelop.github.io/apidocs/spot_v3_en/>, checked 2026-12-22.

A key without a linked IP address expires after 90 days (same page, FAQ Q1). **Unconfirmed:** which code an expired key returns. If it is not one of the above, the user gets the general failure message instead of the advice to replace the key.

## Jurisdiction

Operator: MEXC (Comoros) Ltd. Poland is not on the prohibited list; France and the Netherlands are. The list is "non-exclusive and subject to change". Finoryt supports importing *historical* exports only and makes no statement about service availability.

## Known gaps

- No data before 2024-10-01.
- No P2P export.
- The Spot API has no P2P, card/fiat purchase, Convert, Earn or Futures history: add those operations manually.
- Internal transfers (`/api/v3/capital/transfer/internal`) and spot ↔ futures transfers are documented but not synced.
- Spot/Funding file columns unknown until a real or published sample is available.
