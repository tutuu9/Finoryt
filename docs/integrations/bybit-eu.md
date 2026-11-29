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

## Mapping (draft)

| Raw | Event | Default tax classification |
|---|---|---|
| Spot Buy with fiat quote (EUR/PLN/USD) | `TRADE` legs: fiat out, crypto in, fee | acquisition cost (fiat + fiat fee) |
| Spot Sell to fiat quote | fiat in, crypto out, fee | revenue (disposal) + disposal cost (fee) |
| Spot trade crypto/crypto quote (incl. USDT/USDC) | crypto out, crypto in | **review** — depends on whether both are *waluty wirtualne* (stablecoins: see tax rules) |
| P2P buy/sell | `TRADE` with `channel=P2P` | acquisition / revenue, link to bank evidence |
| Express / third-party deposit | card/third-party purchase | acquisition |
| Fiat deposit/withdraw | `DEPOSIT`/`WITHDRAWAL` fiat | not taxable; fee → review |
| Crypto deposit/withdraw | `TRANSFER` candidate | not taxable; network fee in crypto → review |
| Earn, bonus, coupon, airdrop | `INCOME_OTHER` | **manual review by default** |

## Known gaps

- No convert/swap report in the Tax API.
- No card spending report (crypto card payments) in the Tax API.
- UI export columns for EU accounts must be verified on a real file.
