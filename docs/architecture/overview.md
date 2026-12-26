# Architecture overview

## Style

**Modular monolith** (ADR-0001): one NestJS API process + one Next.js web app + one worker process (same codebase as the API, different entry point), PostgreSQL. Domain logic lives in framework-free packages so the tax engine and ledger are tested without infrastructure.

## Packages (created only when their first feature lands)

| Package | Responsibility | Depends on |
|---|---|---|
| `packages/shared` | Decimal helpers, Money/Quantity types, Result/Error types, date/timezone utils | — |
| `packages/ledger` | Domain model: RawRecord → Event/Legs, classification types, matching rules, idempotency keys; monthly report, scenarios, balance checks, prices, portfolio value and returns | shared |
| `packages/tax-engine/poland` | Pure functions: `(events, classifications, fxApplied, carryForward, ruleSet) → Pit38Result + explanations` | shared, ledger (types only) |
| `apps/api/src/finance` | File parsing pipeline (CSV/XLSX), limits, preview, row errors | shared, ledger |
| `packages/integrations/<source>` | Per-source mapping of raw rows/API records to ledger events; read-only API clients | shared, ledger |
| `packages/integrations/nbp` | NBP client + rate selection rule | shared |
| `packages/integrations/okx-eu/candles` | Public daily closing prices, without an account or a key | shared |
| `packages/database` | Prisma schema, migrations, repositories | ledger |
| `apps/api` | NestJS REST, auth, ownership checks, OpenAPI, job enqueue | all |
| `apps/web` | Next.js UI, next-intl | API client |

ESLint prevents `shared`, `ledger` and `tax-engine` from importing NestJS, Prisma or Next.js, including type imports, re-exports and the Prisma client exposed by `packages/database`. The rule runs as part of `pnpm lint` (ADR-0001).

## Data flow

```mermaid
flowchart LR
  F[File / API record] --> RR[RawRecord<br/>immutable, hashed]
  RR --> N[Normalizer<br/>per source adapter]
  N --> E[Event + Legs<br/>asset, qty, fiat, fee, time+tz]
  E --> M[Reconciliation<br/>transfer pairs, bank evidence, duplicates]
  M --> C[Classification<br/>auto rule or manual + reason]
  C --> R{Review needed?}
  R -- yes --> Q[Review queue]
  Q --> C
  R -- no --> FX[NBP rate<br/>last business day before]
  FX --> T[Tax engine<br/>rule set PL-YYYY-vN]
  T --> P[PIT-38 fields 36-45<br/>+ explanation per amount]
  P --> S[ReportSnapshot<br/>immutable]
  S --> X[Summary + CSV export]
```

The web report opens the included revenue and cost lines from its saved snapshot. One operation can contribute multiple lines, such as a sale and its fee. Follow a line to the operation, classification history, and raw records. Derived fields link to their component amounts. Prior-year costs show the saved carry-forward source. Blockers link to affected operations when the snapshot identifies them. A stale report retains its saved amounts and exchange rates, while the operation details can show later changes.

## Import pipeline

[Personal finance implementation](../../ARCHITECTURE.md) uses in-memory parsing, preview and explicit confirmation in one serializable transaction. Raw rows link to a SyncRun carrying the file digest. No original upload is stored. The [file contract](../finance.md) explains deduplication and limitations.

## Portfolio value

```mermaid
flowchart LR
  E[Active events + legs] --> L[Ledger: portfolio]
  B[BalanceCheckpoint] --> L
  P[AssetPrice<br/>entered, file, OKX, Trading 212] --> L
  T[Own executions] --> L
  N[NBP cache<br/>last rate on or before the day] --> L
  L --> V[Value history, holdings, TWR, MWR]
```

The API loads the owner's history, balances, prices and transfer decisions in one read transaction, then asks NBP for days that are not cached yet. [The ledger](../../packages/ledger/src/portfolio.ts) computes everything on each request without I/O. The only outbound price request is the update the user starts, see [ADR-0014](../adr/0014-portfolio-value.md).

## Background jobs

Exchange sync, the daily tax reminders and the hourly sync schedule use pg-boss on PostgreSQL (ADR-0007). Every job that works on one user's data carries `userId` and rechecks ownership; the two scheduled jobs (`reminders.daily`, `sync.schedule`) go through all users and handle each one separately. Statement import, rate prefetch, price update, report and export are request-driven.

## Shared model for files and APIs

Both file rows and API records become `RawRecord` linked to `SyncRun.origin = FILE | API`; adapters output the same `Event` shape. File/API overlap is resolved by the same idempotency keys (external IDs like OrderID/TradeID/Txid are preferred over content hashes). See ADR-0005.
