# @finoryt/ledger

Pure domain model between raw exchange data and the tax engine:

```text
RawRecord (immutable, idempotency key) → LedgerEvent + legs → Classification (rule or manual) → tax-engine entries
```

- `assignIdempotencyKeys` — `ext:<dataset>:<id>` or content hash + occurrence within a batch (re-import safe, identical legitimate trades kept).
- `AssetQualifier` — fiat / virtual currency / not virtual currency / unknown, from a versioned table. Stablecoins are `UNKNOWN` until confirmed.
- `classifyEvent` — default rules (buy, sell, crypto↔crypto, payment, transfers, fiat movements, rewards → review). Conservative: unconfirmed deductions are not taken by default.
- `applyOverride` — user decision from the review queue; requires a reason.
- `toTaxEntries` — selects events of a tax year by Europe/Warsaw local date, attaches NBP rates, emits `NEEDS_REVIEW` entries for unresolved events.

See `docs/architecture/data-model.md` and `test/ledger.test.ts` (includes an end-to-end check against the reference calculations).
