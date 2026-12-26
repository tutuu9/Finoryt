# Data model (draft)

This page records the original design. The [current schema](../../packages/database/prisma/schema.prisma) and [implementation audit](../../ARCHITECTURE.md) describe the deployed table names, nullable finance fields, raw row provenance and upgrade path. The additive Reconciliation table stores explicit duplicate, FX and split-transfer decisions by owner and evidence digest. Personal broker adjustments use the existing ADJUSTMENT type, an explicit financeKind, security legs and an optional relatedAsset for spin-offs.

Three tables belong to personal finances only. The tax engine never reads them, and they are removed with their user.

| Table | Key | Content |
|---|---|---|
| `FinanceScenario` | id, unique name per user | Inputs of a saved forecast. The forecast itself is never stored |
| `BalanceCheckpoint` | id, unique account, asset and day | Signed balance at the end of a day, `MANUAL` or `STATEMENT`. Removed with its account |
| `AssetPrice` | user, asset and day | Closing price of one unit, its currency (fiat or another asset such as USDT) and its origin: `MANUAL`, `FILE`, `MARKET` or `BROKER` |

PostgreSQL, Prisma. All amounts `Decimal` → `numeric(38,18)` for quantities and `numeric(20,2)` for PLN field values; FX rates `numeric(18,8)`. Every user-owned table has `userId` (indexed) and all queries are scoped by it. Timestamps stored as `timestamptz` (UTC) **plus** the original string and timezone.

## Entities

```prisma
model User            { id String @id; email String @unique; locale String; createdAt DateTime }

model TaxYear         { id String @id; userId String; year Int; ruleSetId String; status TaxYearStatus
                        @@unique([userId, year]) }

model Source          { id String @id; userId String; kind SourceKind /* BYBIT_EU, OKX_EU, MEXC, REVOLUT, ZEN, MANUAL */; label String }
model Account         { id String @id; sourceId String; externalRef String? /* masked */; currency String? }

model Credential      { id String @id; sourceId String; encKey Bytes; encSecret Bytes; scopes String[];
                        lastUsedAt DateTime?; revokedAt DateTime? }

model ImportBatch     { id String @id; userId String; sourceId String; origin Origin /* FILE, API */;
                        fileId String?; adapterVersion String; periodFrom DateTime?; periodTo DateTime?;
                        status ImportStatus; stats Json; startedAt DateTime; finishedAt DateTime? }

model StoredFile      { id String @id; userId String; sha256 String; mime String; size Int; path String;
                        retention Retention; deletedAt DateTime? }

model RawRecord       { id String @id; userId String; batchId String; accountId String; lineNo Int?;
                        externalId String?; contentHash String; payload Json; rawTime String; rawTz String?
                        @@unique([accountId, idempotencyKey]) idempotencyKey String }

model Event           { id String @id; userId String; accountId String; type EventType; channel String?;
                        occurredAt DateTime; localDate DateTime @db.Date /* Europe/Warsaw */;
                        status EventStatus /* ACTIVE, SUPERSEDED, DELETED */; note String? }
model EventLeg        { id String @id; eventId String; role LegRole /* IN, OUT, FEE */; asset String;
                        quantity Decimal; fiatAmount Decimal?; fiatCurrency String? }
model EventSource     { eventId String; rawRecordId String  @@id([eventId, rawRecordId]) }

model Classification  { id String @id; eventId String; taxKind TaxKind; amountRole AmountRole?;
                        origin ClassOrigin /* RULE, MANUAL */; ruleId String?; reason String?;
                        reviewStatus ReviewStatus /* AUTO_OK, NEEDS_REVIEW, CONFIRMED, REJECTED */;
                        validFrom DateTime; supersededById String? }

model MatchLink       { id String @id; userId String; kind MatchKind /* TRANSFER_PAIR, BANK_EVIDENCE, DUPLICATE */;
                        aId String; bId String; score Decimal; status MatchStatus /* SUGGESTED, CONFIRMED, REJECTED */ }

model Document        { id String @id; userId String; fileId String; eventId String?; rawRecordId String?;
                        locator String? /* e.g. "row 42" */; description String? }

model FxRate          { currency String; effectiveDate DateTime @db.Date; table String; no String; mid Decimal;
                        fetchedAt DateTime  @@id([table, currency, effectiveDate]) }
model FxApplied       { id String @id; legId String; rateCurrency String; rateDate DateTime @db.Date; tableNo String;
                        mid Decimal; plnAmount Decimal; override Boolean; overrideReason String? }

model AssetQualification { asset String; qualification VcQualification; source String; checkedAt DateTime;
                           version String  @@id([asset, version]) }

model CarryForward    { id String @id; userId String; fromYear Int; amount Decimal;
                        origin CfOrigin /* FINORYT_SNAPSHOT, MANUAL_FILED_RETURN */; snapshotId String?;
                        evidenceDocId String?; selected Boolean }

model ReportSnapshot  { id String @id; userId String; taxYearId String; ruleSetId String; engineVersion String;
                        inputHash String; result Json; blockers Json; preliminary Boolean;
                        createdAt DateTime; staleReason String? }
model ExportFile      { id String @id; snapshotId String; kind ExportKind; fileId String; downloadedAt DateTime? }

model Reminder        { id String @id; userId String; taxYear Int; kind ReminderKind; dueAt DateTime;
                        offsetsDays Int[]; userMarkedDone Boolean }
model Notification    { id String @id; userId String; kind String; payload Json; readAt DateTime? }

model AuditLog        { id String @id; userId String; actor String; action String; entity String;
                        entityId String; before Json?; after Json?; at DateTime }
```

## Idempotency

`idempotencyKey` per account:

1. `ext:<type>:<externalId>` when the source provides a stable ID (Bybit `TradeID`, OKX `Order ID`+fill, `Txid`).
2. Otherwise `hash:<sha256(normalized row)>:<occurrence>` where `occurrence` = 1..n for identical rows within the **same file**. Re-uploading the same file reproduces the same keys (no duplicates); two legitimately identical trades in one file are kept as occurrences 1 and 2.
3. Cross-file identical rows without IDs (overlapping periods) → `MatchLink(kind=DUPLICATE, status=SUGGESTED)`; the user confirms.

## Scheduled sync

`ExchangeAccount.autoSync` (default true) turns the [automatic sync](../../apps/api/README.md#automatic-sync) of an account on or off. `SyncRun.trigger` (`USER`, `SCHEDULE`) tells who started a run. The next start is not stored: it follows from the run journal. Failure notices are claimed in `ReminderDelivery` with the key `sync-failed:<first failed run>:<reason>`.

## Corrections and audit

A raw record that backs an operation is never modified. A record stored before it was final (e.g. a pending deposit) has no operation yet; its payload is replaced when the exchange reports a newer state. Manual edits create a new `Classification` (superseding the previous) or an `ADJUSTMENT` event with reason. Every change writes `AuditLog`. Deleting a document referenced by a snapshot marks the snapshot as "evidence removed" — its numbers stay reproducible because the snapshot stores the inputs it used.

## Event types (implemented in `packages/ledger/src/types.ts`)

`TRADE, TRANSFER_IN, TRANSFER_OUT, FIAT_DEPOSIT, FIAT_WITHDRAWAL, CRYPTO_PAYMENT, REWARD, FEE, ADJUSTMENT, UNKNOWN` (+ `channel`: `SPOT, CONVERT, P2P, CARD, OTC, EARN, AIRDROP, BONUS, NETWORK, MANUAL`).

Buy / sell / crypto↔crypto are not separate event types: a `TRADE` has one `OUT` leg, one `IN` leg and optional `FEE` legs, and the classification decides the meaning from the asset qualification (fiat, virtual currency, unknown). The `IN` leg of a sale is the **gross** proceeds; fees are separate legs (or, if the source reports net only, no fee leg — never both).

## Classification (implemented in `packages/ledger/src/classify.ts`)

| Classification kind | When | Tax lines |
|---|---|---|
| `VC_BUY` | fiat → virtual currency | acquisition cost (+ fiat fee); crypto fee → review |
| `VC_SELL` | virtual currency → fiat | revenue (gross) + disposal cost (fiat fee); crypto fee → review |
| `VC_TO_VC` | both assets are virtual currencies | none (fees not deductible, S1) |
| `VC_PAYMENT` | crypto spent, value received known | revenue = value received |
| `OWN_TRANSFER`, `FIAT_MOVEMENT` | transfers, fiat deposits/withdrawals | none; fees not deducted by default |
| `FIAT_EXCHANGE` | fiat ↔ fiat | none (out of scope) |
| `MANUAL_ADJUSTMENT` | explicit lines with reason | as entered |
| `NEEDS_REVIEW` | unknown asset (incl. stablecoins), rewards/earn/airdrops, standalone fees, malformed events | none until resolved |

Asset qualification table: `packages/ledger/src/assets.ts` (versioned; stablecoins deliberately `UNKNOWN` until FIN-007 / advisor answer). Tax-engine line kinds: `VC_DISPOSAL_REVENUE, VC_ACQUISITION_COST, VC_DISPOSAL_COST, NEEDS_REVIEW`.
