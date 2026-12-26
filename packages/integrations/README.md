# @finoryt/integrations

Read-only API clients and a CLI (`finoryt-sync`) that download raw exchange history into a **private folder outside the repository**. The same clients and the mappers (`mapOkxEu`, `mapBybitEu`, `mapMexc`: raw records → ledger events) are used by the in-app sync.

| Source | What the API gives (checked 2026-11-29) | What it does not give |
|---|---|---|
| OKX EU (`eea.okx.com`) | Funding bills **since 2021-02-01** (deposits, withdrawals, convert, P2P/fiat orders, earn, airdrops); deposits; withdrawals; convert history; spot fills and trading bills for 3 months; quarterly trading-bill archives since 2021 (`okx-archive`) | — |
| Bybit EU (`api.bybit.eu`) | Tax API reports in 60-day windows: spot trades, crypto/fiat/P2P/card/third-party deposits, withdrawals; optionally earn, bonus, airdrop. Files are ORC | Convert/swap, card spending |
| MEXC (`api.mexc.com`, re-checked 2026-12-22) | Balances, deposits/withdrawals (89-day windows; older ones may be refused), dust conversion, spot trades **last month only** | Older trades (use web Account Data Export, from 2024-10-01), P2P, card/fiat purchases, Convert, Earn, Futures |

## Safety

- Only GET requests (Bybit Tax API: POST to four fixed read endpoints); hosts are allowlisted, HTTPS only.
- OKX: the run aborts unless the key permission is exactly `read_only`. Bybit EU and MEXC have no endpoint to check key permissions — create read-only keys.
- Output and the env file are refused if they are inside the git repository.
- Secrets are never printed; errors do not include request headers.

## Usage

```powershell
pnpm install
pnpm build
# put keys into D:\Finoryt-private\.env (see .env.example)
node packages/integrations/dist/cli/main.js okx      --env D:\Finoryt-private\.env --out D:\Finoryt-private\sync
node packages/integrations/dist/cli/main.js okx-archive --env D:\Finoryt-private\.env --out D:\Finoryt-private\sync --year 2025 --quarter Q1
node packages/integrations/dist/cli/main.js bybit-eu --env D:\Finoryt-private\.env --out D:\Finoryt-private\sync --from 2024-01-01
node packages/integrations/dist/cli/main.js mexc     --env D:\Finoryt-private\.env --out D:\Finoryt-private\sync
```

Each run writes `<out>/<source>/*.jsonl`, `manifest.json` (counts, windows, warnings) and `structure.json` — field names and value shapes only (no amounts, ids, addresses or timestamps), safe to share for building synthetic fixtures.

`TRADE_HISTORY` (`src/trade-history.ts`) states how far back each API returns trades; the API uses it for the completeness check. `isKeyRejected` (`src/key-errors.ts`) tells a key that no longer works from other errors.

OKX mapping check: `node packages/integrations/dist/cli/main.js okx-preview --dir D:\Finoryt-private\sync\okx-eu` maps and classifies the downloaded data and writes `preview-summary.json` (counts only, safe to share).

Bybit EU ORC files: `python -m pip install pyarrow`, then `python -I scripts/orc-to-jsonl.py D:\Finoryt-private\sync\bybit-eu` and `node packages/integrations/dist/cli/main.js summarize --dir D:\Finoryt-private\sync\bybit-eu`.

## Tests

`pnpm test` — all HTTP is faked; no network, synthetic data only.
