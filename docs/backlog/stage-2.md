# Stage 2: First end-to-end scenario

## FIN-020 Tax engine core (PL)

`area:tax-engine` **P0** · deps: FIN-010

- [ ] Pure function computing poz. 36–45 semantics with explanations per amount
- [ ] Rule sets `PL-2025-v1` (verified) and `PL-2026-v1` (provisional)
- [ ] All cases in `docs/tax/reference-calculations.md` pass (T-1…RS-1)
- [ ] Rounding per S3; Decimal only

## FIN-021 NBP rate service

`area:nbp` **P0** · deps: FIN-010

- [ ] Last-business-day-before selection via range query; FX-1 cases pass
- [ ] Permanent cache; missing rate → blocker; manual override with reason + audit

## FIN-022 Ledger model and classification rules

`area:ledger` **P0** · deps: FIN-010

- [ ] Event/leg types, tax kinds, default rules for BUY/SELL/EXCHANGE/TRANSFER/DEPOSIT/WITHDRAWAL
- [ ] Asset qualification table; UNKNOWN → review
- [ ] Idempotency key generator with occurrence counter

## FIN-023 Import pipeline (CSV)

`area:import` **P0** · deps: FIN-011, FIN-022

- [ ] Upload, limits, preview, confirm; report: parsed/imported/duplicates/rejected (line + reason)
- [ ] Re-upload → 0 new rows; interrupted import resumable

## FIN-024 OKX EU trading-history adapter

`area:integration` **P0** · deps: FIN-001, FIN-023

- [ ] Maps synthetic fixture rows to events incl. fee/fee unit; documented mapping table
- [ ] Unsupported row types reported, not dropped silently

## FIN-025 Events, review queue, manual reclassification

`area:api` `area:web` **P0** · deps: FIN-023

- [ ] List with search/filter/sort/pagination; event detail with raw record, history, FX
- [ ] Reclassify with mandatory reason; audit log

## FIN-026 Calculation, snapshot and PIT-38 summary screen

`area:api` `area:web` **P0** · deps: FIN-020, FIN-021, FIN-025

- [ ] Snapshot stores rule set, inputs hash, rates, blockers
- [ ] Summary with Polish field names, drill-down, preliminary banner

## FIN-027 Summary + detail CSV export

`area:api` **P0** · deps: FIN-026

- [ ] Detail totals reconcile to summary; formula escaping; warnings and status included

## FIN-028 E2E test of the scenario in Docker (PL/EN)

`area:infra` **P0** · deps: FIN-014, FIN-027
