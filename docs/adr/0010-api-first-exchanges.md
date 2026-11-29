# ADR-0010: API-first for exchanges, files for banks

Status: Accepted (2026-11-29) — decided by the maintainer.

## Context

The original plan was file import first. The maintainer prefers starting with exchanges that offer official read-only APIs (OKX EU, Bybit EU, MEXC) and integrating banks (Revolut, ZEN) and file formats later.

Verified API coverage (2026-11-29):

- **OKX EU** — funding bills since 2021-02-01 via `GET /api/v5/asset/bills-history` (deposits, withdrawals, convert, P2P/fiat, earn), spot fills for 3 months, older trading bills via quarterly archive. Key permission verifiable (`account/config → perm`).
- **Bybit EU** — only the asynchronous Tax API v3 (no v5 trading endpoints documented for EU); 60-day windows; ORC files; no convert report.
- **MEXC** — trades only for the last month; deposits/withdrawals in 90-day windows.

## Decision

1. Build `packages/integrations` with read-only clients and a `finoryt-sync` CLI that stores raw records **outside the repository**, plus a values-free `structure.json`.
2. First end-to-end adapter: **OKX EU via API** (most complete history, verifiable read-only key).
3. Bybit EU via Tax API second (needs ORC conversion — `scripts/orc-to-jsonl.py`, pyarrow; a JS/sidecar solution decided when the importer lands in the app).
4. MEXC API for recent activity; older MEXC history still needs the web export.
5. Revolut / ZEN and exchange file formats follow in stage 3.

## Consequences

- Credential storage (encrypted, revocable) moves earlier in the roadmap — needed before API sync runs inside the app; until then the CLI reads keys from a private env file.
- Gaps that APIs cannot close (Bybit convert, MEXC history before last month) are surfaced as source limitations.
