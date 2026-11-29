# Testing strategy

| Level | Tool | Scope |
|---|---|---|
| Unit (pure) | Vitest | `tax-engine`, `ledger` rules, Decimal helpers, NBP rate selection, idempotency key generation |
| Adapter | Vitest + synthetic fixtures | Each source format: valid file, schema drift (renamed/extra columns), broken rows, decimal/timezone variants |
| Integration | Vitest + Testcontainers (PostgreSQL) | Imports with re-upload, overlapping periods, concurrent imports, transaction rollback, ownership isolation |
| API | Supertest | Auth, CSRF, IDOR (foreign IDs → 404), upload limits, problem+json codes |
| E2E | Playwright | End-to-end scenario from [scope.md](scope.md) in PL and EN, in Docker Compose |
| Contract (later) | recorded API responses (synthetic) | Pagination, rate-limit (429/backoff), history window |

## Mandatory deterministic cases

Every case in [tax/reference-calculations.md](tax/reference-calculations.md) becomes a named test with expected PLN values and a comment referencing the rule (S1–S6). Additionally:

- **Rates:** Decimal precision, per-conversion rounding, weekend/holiday previous business day, missing rate, year boundary (FX-1).
- **Import:** same file twice → 0 new rows; two identical legitimate trades in one file → 2 events; overlapping exports → duplicate suggestions; interrupted import resumes; unsupported row types listed.
- **Reconciliation:** transfer pair matching with fee and time skew; bank evidence attaches without creating a tax event; rejected suggestion stays rejected; recalculation after a correction.
- **Export:** summary equals sum of detail rows; preliminary flag + blockers present; formula escaping.
- **Security:** user A cannot read user B's events, documents, snapshots, exports, jobs.

## Fixtures

`tests/fixtures/synthetic/<source>/<case>.csv` — invented values; header structure copied from verified real exports. Each fixture has a README line: source, export name, generated-by, structure verified on date.
