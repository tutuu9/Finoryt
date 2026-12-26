# Bybit EU

Checked 2026-11-29. Real export: **pending file verification**.

## Official entry points

- Tax API — data export: <https://bybit-exchange.github.io/eu-docs/tax/data-export>
- Tax API — request report: <https://bybit-exchange.github.io/eu-docs/tax/report>
- Tax API — status / enums / field explanations: `.../eu-docs/tax/status`, `.../tax/enum`, `.../tax/explain`
- API intro (auth, hosts): <https://bybit-exchange.github.io/eu-docs/v3/intro>
- Self-export help (global help centre; EU applicability **unconfirmed**): <https://www.bybit.com/en-GB/help-center/article/How-to-Self-Export-Account-Data>

## Tax API (confirmed-docs)

Hosts: `https://api.bybit.eu`, `https://api.bytick.eu`; testnet `https://api-testnet.bybit.eu`. Keys are created at bybit.eu API management.

| Step | Endpoint | Body | Result |
|---|---|---|---|
| Create | `POST /fht/compliance/tax/v3/private/create` | `type`, `number`, `startTime`, `endTime` (strings, UNIX seconds) | `queryId` |
| Status | `POST /fht/compliance/tax/v3/private/status` | `queryId` | `-1` failed, `0` queued, `1` processing, `2` processed, `3` expired |
| Files | `POST /fht/compliance/tax/v3/private/url` | `queryId` | JSON string `{Files:[…], Basepath:"https://…s3…"}`; multiple `part-*` files + `_SUCCESS` |

- Range: **max 60 days** from `startTime`; `startTime` inclusive, `endTime` exclusive; day precision at 00:00 UTC.
- Auth headers: `X-BAPI-API-KEY`, `X-BAPI-TIMESTAMP`, `X-BAPI-SIGN`, `X-BAPI-SIGN-TYPE: 2`, `X-BAPI-RECV-WINDOW`; HMAC-SHA256 or RSA-SHA256.
- File format: ORC (inferred from the official sample using `pandas.read_orc`) — **unconfirmed as a contract**.
- Not stated: required key permission, key expiry, rate limits, history depth, S3 URL expiry. (Third-party Blockpit guide says EU keys must be renewed every 3 months — unconfirmed.)
- Docs inconsistency: the example body uses `type: TRADE, number: "2"` while the enum lists only `TRADE/1`.

### Report types and documented fields

| Type / number | Report | Fields |
|---|---|---|
| TRADE/1 | Spot Trade History | OrderID, TradeID, Symbol, Side (Buy/Sell), QuoteCoin, BaseCoin, ExecPrice, ExecValue, TradingFee, FeeToken, TradeTime (ms) |
| EARN/1…8 | Savings yield, liquidity mining, dual asset, DeFi mining, Launchpool, Sharkfin | e.g. AssetEarnedCoin, EffectiveStakingAmount, Yield, TradeTime |
| DEPOSIT&WITHDRAWAL/1 | Crypto deposit | Txid, DepositType, ChainType, Symbol, FinalAmount, OrderTime, CompletedTime |
| …/2 | P2P | OrderID, OrderType, P2pSide, Fiat, FiatAmount, Coin, CoinPrice, CoinAmount, OrderTime, CompletedTime |
| …/3 | Fiat deposit & withdraw | OrderID, Type, Fiat, DepositAmount, FinalAmount, Fee, PaymentMethods, OrderTime, CompletedTime |
| …/4 | Express order (card buy) | OrderID, Side, Fiat, DepositAmount, DestinationCoin, CoinPrice, FinalAmount, Fee, … |
| …/5 | Third-party deposit | OrderID, Txid, Platform, Fiat, DepositAmount, DestinationCoin, CoinPrice, FinalAmount, … |
| …/6 | Crypto withdraw | Txid, ChainType, Coin, FinalAmount, Fee, OrderTime, CompletedTime |
| …/7 | NFT deposit/withdraw | not described |
| BONUS/1–2, AIRDROP/1 | Coupons, bonuses, airdrops | Coin, FinalAmount, CompletedTime (+ TransferType for airdrops) |

### Other endpoints

- `POST /fht/compliance/tax/v3/private/registertime` → `registerTime` (UNIX seconds) — used as the default sync start.
- The EU docs site has only "Tax API V3" and "FinAPI Sandbox"; all `/eu-docs/v5/*` pages return 404 (checked 2026-11-29). Global v5 endpoints (`/v5/execution/list` etc.) are **not** documented for Bybit EU and are not used.
- No server-time endpoint is documented; `finoryt-sync` aligns its clock from the `server_timestamp[...]` value in retCode 10002 errors.

## Mapping

Status: **confirmed-docs, not verified on a real file** (#26). Implementation: `packages/integrations/src/bybit-eu/map.ts`; fields re-checked at <https://bybit-exchange.github.io/eu-docs/tax/explain> on 2026-12-01. Input rows are the JSONL produced by `scripts/orc-to-jsonl.py` (all values strings; JSON numbers are reported as issues). Timestamps are UNIX ms, read as UTC. Each report is the only source for its operation; the Tax API has no status field, so every row is treated as completed.

| Report (dataset) | Event | Notes |
|---|---|---|
| TRADE/1 (`trade-1`) | `TRADE`/SPOT: quote out = `ExecValue` (gross), base in = `ExecValue / ExecPrice`, `TradingFee` in `FeeToken` as FEE leg | No quantity field is documented; if the division is not exact the row becomes `UNKNOWN` for manual entry. Fee sign undocumented: positive = paid, negative = rebate (`REWARD`). `ExecValue` unit ("Transacted volume") assumed to be the quote coin. |
| DEPOSIT&WITHDRAWAL/1 | `TRANSFER_IN`/NETWORK, `FinalAmount` of `Symbol` at `CompletedTime` | |
| …/2 P2P | `TRADE`/P2P (buy: fiat out, coin in; sell: reverse) | unknown `P2pSide` → `UNKNOWN` |
| …/3 fiat | `FIAT_DEPOSIT` / `FIAT_WITHDRAWAL` with `FinalAmount`, `Fee` as FEE leg | |
| …/4 express (card), …/5 third-party | `TRADE`/CARD or OTC: fiat out = `DepositAmount − Fee`, coin in = `FinalAmount`, fee as FEE leg | assumes `DepositAmount` includes `Fee` |
| …/6 crypto withdraw | `TRANSFER_OUT`/NETWORK with `Fee` (in `Coin`) as FEE leg | |
| …/7 NFT | skipped (no documented fields) | raw record kept |
| EARN/*, BONUS/*, AIRDROP/1 | `REWARD` (EARN / BONUS / AIRDROP) → manual review | airdrop `TransferType` withdrawal → `UNKNOWN` |

### In-app sync

Supported since 2026-12-03: the worker downloads the ORC reports, converts them with pyarrow (`scripts/orc-to-jsonl.py`, bundled in the Docker image) and maps them with `mapBybitEu` — see [ADR-0012](../adr/0012-bybit-orc-in-app-sync.md) (revision). Observed on a real export: ORC, Snappy compression, Java writer version 7.

Errors that mean the key itself must be replaced (`KEY_REJECTED`): retCode 10003, 10004, 10005, 10007, 10010, 33004. The EU docs have no error table, so the codes come from the global one at <https://bybit-exchange.github.io/docs/v5/error> (checked 2026-12-22); **unconfirmed** for the EU Tax API.

## Known gaps

- No convert/swap report in the Tax API.
- No card spending report (crypto card payments) in the Tax API.
- UI export columns for EU accounts must be verified on a real file.

## Observed on a real account (2026-12-03, structure only)

- `TRADE/1` rows carry `FilledQty` (executed base quantity), which the docs do not list; the mapper uses it instead of deriving `ExecValue / ExecPrice`. `Side` is lower-case (`buy`/`sell`); the docs show `Buy`/`Sell`. Mapper 0.2.0 accepts both.
- A burst of report calls (7 creates + status polling every 5 s) was answered with HTTP 403 "You have been denied access" and `retCode 10016 Internal System Error`. Calls are now spaced 1.5 s apart, polling every 15 s, and `10016` is retried. A run where a report failed keeps no `periodTo`, so the next sync fetches that window again.
