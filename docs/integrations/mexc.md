# MEXC

Checked 2026-11-29. Real export: **not available** (user has none yet).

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

Base `https://api.mexc.com`. Per-endpoint scopes (e.g. `SPOT_ACCOUNT_READ`, `SPOT_WITHDRAW_READ`). `GET /api/v3/myTrades` — **last 1 month only**; deposit/withdraw history — 90-day span per query. Keys without IP binding expire after 90 days. Limits: 500 weight / 10 s per IP and per UID.

**Implication:** API is not a full-history source — file export is primary, API only for ongoing sync.

## Jurisdiction

Operator: MEXC (Comoros) Ltd. Poland is not on the prohibited list; France and the Netherlands are. The list is "non-exclusive and subject to change". Finoryt supports importing *historical* exports only and makes no statement about service availability.

## Known gaps

- No data before 2024-10-01.
- No P2P export.
- Spot/Funding file columns unknown until a real or published sample is available.
