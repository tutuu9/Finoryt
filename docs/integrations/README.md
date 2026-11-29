# Integrations

One document per source. Each must state: how to obtain the export (menu path), formats, operation types, timezones, history limits, adapter version, official links, known gaps, and the verification status (docs vs real file).

| Source | Doc | Adapter version |
|---|---|---|
| Bybit EU | [bybit-eu.md](bybit-eu.md) | — (not implemented) |
| OKX EU | [okx-eu.md](okx-eu.md) | — |
| MEXC | [mexc.md](mexc.md) | — |
| Revolut Personal | [revolut.md](revolut.md) | — |
| ZEN.COM Personal | [zen.md](zen.md) | — |
| NBP | [nbp.md](nbp.md) | — |

## Checklist for a new adapter

1. Official documentation links + check date.
2. Real export inspected locally (outside the repo); only headers and value *shapes* recorded.
3. Synthetic fixture in `tests/fixtures/synthetic/<source>/` reproducing every column and edge case (fees in another asset, partial fills, timezone offsets, decimal separators, empty cells).
4. Stable idempotency key per row (see [../architecture/data-model.md](../architecture/data-model.md#idempotency)).
5. Mapping table: raw row type → normalized event type → default classification → review rule.
6. Known gaps listed and surfaced in the UI as source limitations.
7. For APIs: pagination, rate limits, backoff, history window, base-URL allowlist entry, minimal (read) permission.
