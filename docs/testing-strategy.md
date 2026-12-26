# Testing strategy

| Level | Tool | Scope |
|---|---|---|
| Unit (pure) | Vitest | `tax-engine`, `ledger` rules, Decimal helpers, NBP rate selection, idempotency key generation |
| Adapter | Vitest + synthetic fixtures | Each source format: valid file, schema drift (renamed/extra columns), broken rows, decimal/timezone variants |
| Integration | Vitest + Testcontainers (PostgreSQL) | Imports with re-upload, overlapping periods, concurrent imports, transaction rollback, ownership isolation |
| API | Supertest | Auth, CSRF, IDOR (foreign IDs → 404), upload limits, problem+json codes |
| E2E | Playwright | OKX EU sync, review, PIT-38 and CSV downloads, statement imports, saved scenario, stated balances and portfolio value in PL and EN, in Docker Compose |
| Contract (later) | recorded API responses (synthetic) | Pagination, rate-limit (429/backoff), history window |

## Mandatory deterministic cases

Every case in [tax/reference-calculations.md](tax/reference-calculations.md) becomes a named test with expected PLN values and a comment referencing the rule (S1–S6). Additionally:

- **Rates:** Decimal precision, per-conversion rounding, weekend/holiday previous business day, missing rate, year boundary (FX-1).
- **Import:** same file twice → 0 new rows; two identical legitimate trades in one file → 2 events; overlapping exports → duplicate suggestions; interrupted import resumes; unsupported row types listed.
- **Reconciliation:** transfer pair matching with fee and time skew; bank evidence attaches without creating a tax event; rejected suggestion stays rejected; recalculation after a correction.
- **Export:** summary equals sum of detail rows; preliminary flag + blockers present; formula escaping.
- **Security:** user A cannot read user B's events, documents, snapshots, exports, jobs.
- **Balances:** first balance fixes the opening amount; one missing operation is reported in one interval only; running balance listed from the oldest or the newest row; payment booked in the next statement; entered value kept after an import.
- **Portfolio:** purchases, sales and deposits do not change the return by themselves; fees do; splits keep the value; an asset without a price stays outside; money-weighted return has no result when several rates fit.
- **Prices:** entered value kept after a file or a download; last known price carried forward and marked after seven days; no assumed stablecoin peg; no request without the user's action.

## Fixtures

`tests/fixtures/synthetic/<source>/<case>.csv` — invented values; header structure copied from verified real exports. Each fixture has a README line: source, export name, generated-by, structure verified on date.

## Browser tests

Run the browser suite from the workspace root with Docker Engine and its Compose plugin running locally.

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
pnpm test:e2e
```

Use `pnpm test:e2e pl` or `pnpm test:e2e en` to run a single locale. The runner builds the application image once and gives each locale fresh Compose volumes, a local HTTPS origin and a one-time owner setup token. OKX and NBP responses come from the synthetic fixture server. The Compose project, test image and volumes are discarded after the run. The same command runs in GitHub Actions.

The [first scenario](https://github.com/tutuu9/Finoryt/issues/25) follows the API-first decision in [ADR-0010](adr/0010-api-first-exchanges.md). It covers initial sync and retry deduplication, dataset coverage, source records and FX provenance, deposits, review and recalculation, verified 2025 fields, provisional 2026 fields, a missing FX rate, and reconciliation of the two downloaded CSVs. It follows links from a blocker and a cost amount to their operations, splits a previously reviewed cost into two lines and checks the history and recalculated totals.

The same scenario continues with personal finances. It imports an XLSX wallet and CSV statements, reads broker positions and executions, confirms and rejects matches, and undoes a duplicate. It then saves a forecast and finds it after a reload, states two balances and gets the payments that explain the difference, downloads coin prices, and checks the value, result and time-weighted return of the portfolio against amounts worked out by hand. The fixture server answers price requests only when they carry no account headers.

A separate browser test simulates the Telegram SDK and an API queue of 101 synthetic operations at 320 CSS pixels. It checks theme and viewport integration, back navigation, and moving to the previous page after resolving the last item. Real Telegram clients on iOS and Android still require device testing. Another one checks the automatic sync switch and the paused state on `/accounts`; the schedule itself is covered by unit and container tests (`apps/api/test/auto-sync*.test.ts`).
