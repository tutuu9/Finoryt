# @finoryt/tax-engine

Pure, deterministic calculation of the **virtual-currency part of PIT-38** (art. 30b ust. 1a ustawy o PIT). No database, network or framework dependencies; only `decimal.js`.

```ts
import { calculatePit38Crypto } from '@finoryt/tax-engine';

const result = calculatePit38Crypto({
  taxYear: 2026,
  entries: [
    { id: 'buy-1', taxKind: 'VC_ACQUISITION_COST', localDate: '2026-01-07', amount: '1000.00', currency: 'EUR',
      fx: { currency: 'EUR', mid: '4.2110', table: '002/A/NBP/2026', effectiveDate: '2026-01-05' } },
  ],
  carryForward: [{ id: 'pit38-2025', fromYear: 2025, amount: '0.00', origin: 'MANUAL_FILED_RETURN', selected: true }],
});
// result.fields.costsYear === '4211.00', result.status === 'PRELIMINARY' (2026 form not verified yet)
```

## What it does

- Annual cost pool (no FIFO): revenue, costs of the year, costs carried from the previous year, income, excess costs to carry forward, tax base (full złoty), 19% tax, foreign tax credit, tax due (full złoty).
- Validates applied NBP rates: same currency, published **strictly before** the event date, at most 14 days earlier.
- Per-conversion rounding to 0.01 PLN (assumption A1, to be confirmed by an advisor).
- Never counts `NEEDS_REVIEW`, out-of-year, duplicate or invalid entries; each becomes a **blocker** and the result is `PRELIMINARY`.
- Carry-forward: exactly one selected candidate from the previous year; discrepancies between a Finoryt snapshot and the filed return are reported.
- Explanation per field (formula + contributing entry ids) and a SHA-256 `inputHash` independent of input order.

## What it does not do

Classification (which events are revenue or cost), fetching rates, or field numbers for unverified years — see `docs/tax/` and `packages/integrations/src/nbp`.

## Rule sets

| Id | Year | Status | Form |
|---|---|---|---|
| `PL-2025-v1` | 2025 | supported | PIT-38(18), poz. 36–45 verified |
| `PL-2026-v1` | 2026 | provisional | not published yet — field numbers hidden |

Rule sets are deep-frozen; corrections create a new revision. Tests in `test/reference-calculations.test.ts` mirror `docs/tax/reference-calculations.md`.
