# Stages 3–4: Sources, reconciliation, calendar, public MVP

## FIN-030 Bybit EU file adapter

`area:integration` **P1** · deps: FIN-001, FIN-023 — fixture-based mapping; gaps (no convert in Tax API) surfaced.

## FIN-031 MEXC file adapter

`area:integration` **P1** · deps: sample export — pre-2024-10-01 gap shown; P2P marked unsupported.

## FIN-032 Revolut and ZEN statement importers (evidence)

`area:integration` **P1** · deps: FIN-001 — rows stored as evidence only; never create tax events.

## FIN-033 Matching: transfer pairs, bank evidence, duplicates

`area:ledger` **P1** · deps: FIN-030, FIN-032

- [ ] Suggestions by ID, amount, currency, direction, time window, fee tolerance
- [ ] Confirm/reject persisted; own transfers never create revenue/cost

## FIN-034 Manual operations and documents

`area:api` `area:web` **P1** · deps: FIN-025 — manual events with evidence; P2P channel; document upload with ownership checks.

## FIN-035 Carry-forward between years

`area:tax-engine` **P1** · deps: FIN-026 — Finoryt snapshot vs filed-return value, discrepancy, no double counting (CF-1, CF-2).

## FIN-036 Completeness checks and coverage panel

`area:web` **P1** · deps: FIN-033 — per-source covered period, missing months, unreviewed count, missing rates.

## FIN-040 Tax calendar and in-app reminders

`area:api` `area:web` **P1** · deps: FIN-013 — deadlines from rule set metadata (Europe/Warsaw), offsets 30/7/1 days, user-managed "prepared/filed" flags.

## FIN-041 Notifications (import done/failed, review needed)

`area:api` **P1** · deps: FIN-023

## FIN-042 Data export and account deletion; retention settings

`area:security` **P1** · deps: FIN-034 — impact on snapshots shown before deleting documents.

## FIN-043 Security hardening pass

`area:security` **P1** — threat-model mitigations verified by tests; CSP/headers; IDOR test suite; backup/restore docs tested.

## FIN-044 Self-hosting docs and v0.1.0 release

`area:docs` `area:infra` **P1** · deps: all P1 — GHCR images, CHANGELOG, measured resources on 2 vCPU/2 GB.
