# Architecture overview

## Style

**Modular monolith** (ADR-0001): one NestJS API process + one Next.js web app + one worker process (same codebase as the API, different entry point), PostgreSQL. Domain logic lives in framework-free packages so the tax engine and ledger are tested without infrastructure.

## Packages (created only when their first feature lands)

| Package | Responsibility | Depends on |
|---|---|---|
| `packages/shared` | Decimal helpers, Money/Quantity types, Result/Error types, date/timezone utils | — |
| `packages/ledger` | Domain model: RawRecord → Event/Legs, classification types, matching rules, idempotency keys | shared |
| `packages/tax-engine/poland` | Pure functions: `(events, classifications, fxApplied, carryForward, ruleSet) → Pit38Result + explanations` | shared, ledger (types only) |
| `packages/importers` | File parsing pipeline (CSV/XLSX), limits, preview, row errors | shared, ledger |
| `packages/integrations/<source>` | Per-source mapping of raw rows/API records to ledger events; API clients (later) | importers, ledger |
| `packages/integrations/nbp` | NBP client + rate selection rule | shared |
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

1. Upload → store file (encrypted volume, SHA-256) → `ImportBatch(status=PENDING)`.
2. Worker: detect format (adapter signature by header set) → parse with limits → preview.
3. User confirms → rows normalized in a single DB transaction per batch chunk; idempotency key per row (`source, account, externalId | contentHash`) with `ON CONFLICT DO NOTHING`.
4. Report: parsed / imported / duplicates / rejected (line + reason) / unsupported types.
5. Interrupted import → batch stays `FAILED` with committed chunks; re-run continues idempotently.

## Background jobs

pg-boss on PostgreSQL (ADR-0007): imports, rate prefetch, recalculation, export, reminders, scheduled sync. Every job that works on one user's data carries `userId` and re-checks ownership; the two scheduled jobs (`reminders.daily`, `sync.schedule`) go through all users and handle each one separately.

## Shared model for files and APIs

Both file rows and API records become `RawRecord` with `origin = FILE | API`; adapters output the same `Event` shape. File/API overlap is resolved by the same idempotency keys (external IDs like OrderID/TradeID/Txid are preferred over content hashes). See ADR-0005.
