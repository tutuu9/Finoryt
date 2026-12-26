# ADR-0013 – Personal finances alongside the crypto tax ledger

Status: Accepted, 2026-12-24. Supersedes only the PIT-only product boundary in ADR-0011. Extended by [ADR-0014](0014-portfolio-value.md) with portfolio value, returns and stated balances.

## Context

The web app needs household cash flows, investment tracking and planning while tax snapshots must remain reproducible. The previous database already supports account ownership, origins, immutable raw records, multi-leg events and classifications.

## Decision

Use the existing event model with an explicit nullable finance kind. Separate household and broker events from crypto classifications at the API boundary. Model goals and assumptions separately. Compute local projections in framework-free ledger code. Use bounded synchronous statement previews and all-or-nothing confirmation. Normalize native tables into existing mapper inputs and retain original fields. Derive automatic transfer matches from active events on both sides of the reporting cutoff. Persist only explicit decisions with owner-bound keys. Recompute the personal view without changing classifications or source events. Retain the existing worker for longer exchange syncs. Never pass raw records to a remote model.

## Reviewed overlaps and broker events

Treat alternate identifiers as candidate evidence. Preserve both immutable originals. A confirmed duplicate selects one active record for totals, review and subsequent crypto calculations. Record the choice and stale marker separately. Bind decisions to effective legs and timestamps. Discard derived matches when those facts change. The tax engine still receives the same versioned input contract.

Model corporate actions as non-tax adjustments with explicit share legs. Preserve aggregate moving-average cost through a full split or ticker change only when the prior position reconciles. Invalidate estimates where basis allocation is unresolved. Report executed FX ratios independently of the NBP conversion policy.

## Consequences

Existing tax events retain their IDs and meaning. File and API records can share idempotency keys. Broker executions do not imply a verified securities tax treatment. Synchronous files are limited in size. Completeness and overlap remain operator-visible checks. See [architecture](../../ARCHITECTURE.md).
