# Source matrix

Source × operation type × format × period × API. Checked 2026-11-29. Status: **D** = confirmed-docs, **F** = verified-file (pending — user's real exports not yet inspected), **U** = unconfirmed.

## Exchanges

| Source | Operation types | File export | Period / history | API (read-only) | Status |
|---|---|---|---|---|---|
| **Bybit EU** | Spot trades (with fee + fee token), crypto deposit/withdrawal (with fee), P2P, fiat deposit/withdrawal, express (card) buy, third-party buy, Earn yields, bonus/coupon, airdrop | UI "Data Export" (format and columns for EU: **U**). Tax API delivers **ORC** part files (inferred from official sample code) | Tax API: max **60 days** per request, `startTime` inclusive, `endTime` exclusive, UNIX seconds, day precision at 00:00 UTC. History depth: **U**. Third-party guide mentions 12 months per UI export (**U**) | **Tax API v3 only** on `api.bybit.eu`: `POST /fht/compliance/tax/v3/private/{registertime,create,status,url}`. EU docs document **no v5 trading/asset endpoints**. Permission & rate limits not stated (**U**). Implemented in `finoryt-sync bybit-eu` | D (API), U (UI file) |
| **OKX EU** (myOKX) | Trading history (fills: fee, fee unit, balance change), order history, funding history (deposits, withdrawals, P2P buy/sell, transfers), deposit/withdrawal history, monthly & custom account statements | CSV or PDF (trading/order/position history); funding format not named (**U**) | Download from Jan/Feb 2021 (sources disagree on exact date); custom statement: past 2 years, UTC cut-off; T+1; time-zone selectable in export settings for trading history | API v5 on **`eea.okx.com`**; permission "Read" (verified via `account/config → perm`). `asset/bills-history` **since 2021-02-01** (1 req/s); `trade/fills-history` 3 months (10/2 s); `account/bills-archive` 3 months; `account/bills-history-archive` quarterly files since 2021-02-01 (12 req/day); `asset/deposit-history`, `asset/withdrawal-history`, `asset/convert/history` (6/s, depth not stated). Implemented in `finoryt-sync okx` | D |
| **MEXC** | Spot, Futures (position/order/trade history, capital flow, statement), Funding history, Fiat, Earn, Sub-account. **P2P not listed** | Futures: Excel or PDF; other types: format **U** | Up to 3 years per report, data only **from 2024-10-01**; 10 exports/month per type (Spot, Futures, Funding); link valid 7 days | Spot API v3 `api.mexc.com`: `myTrades` only **last 1 month**; deposit/withdraw history 90-day span; keys without IP expire after 90 days | D (U for spot format) |

Poland is **not** on MEXC's prohibited-jurisdiction list (User Agreement updated 2026-11-12), but France and the Netherlands are; availability of fiat/P2P for PL users is not stated. Supporting historical exports does not imply that the service is available for new trading.

## Banks (payment evidence only)

| Source | Purpose | Format | Period | API | Status |
|---|---|---|---|---|---|
| **Revolut Personal** | Confirm fiat legs: card/bank payment for a crypto purchase, transfers to/from exchanges | Per-currency statement; official help lists **PDF and Excel** (help page blocked automated reading on 2026-11-29; search snippet only). CSV: community reports only → **not supported until verified** | User-selected timeframe | No official Personal API (Business API ≠ Personal). Not verified (**U**) | U → F pending |
| **ZEN.COM Personal** | Exchange payouts, outgoing transfers, fiat side of P2P | **CSV or PDF**, per currency (search snippet of official help; page blocked automated reading). Separate "Statement of Fees" | Month, year, or date range | docs.zen.com covers merchant payments only (not verified) | U → F pending |

## Reference data

| Source | Data | Format | Period | API | Status |
|---|---|---|---|---|---|
| **NBP** | Table A mid rates (`mid`), table number (`no`), `effectiveDate` | JSON / XML | From 2002-01-02; max **93 days** per query; 404 when no table for the date/range | `https://api.nbp.pl/api/exchangerates/rates/a/{code}/{startDate}/{endDate}/`; HTTPS only since 2025-08-01; rate limits not stated | D |
| **OKX EU public prices** (portfolio value only, checked 2026-12-24) | Daily closing price of a coin | JSON | EUR pairs since late 2023, USDT pairs since before 2019; max **300 days** per request | `https://eea.okx.com/api/v5/market/history-candles`, no key, 20 requests per 2 s by IP | D |

## Manual input

Operations without exportable history (external sale, crypto payment for goods, P2P outside an exchange, lost exchange history) are entered manually with mandatory: date/time + timezone, asset, quantity, fiat amount + currency, counterparty/channel, and at least one evidence document or a written justification.

## Known gaps (must be shown in the UI)

- Bybit EU Tax API has **no convert/swap report type** — conversions on Bybit EU cannot be covered by the Tax API alone.
- MEXC exports exclude data **before 2024-10-01** — older history requires manual entry or MEXC support.
- MEXC P2P not exportable per docs.
- OKX app exports are limited to 12 months; use web.
- Revolut / ZEN statements show payments but **not** which crypto asset was bought/sold; they never replace an exchange record.
