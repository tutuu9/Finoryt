# ADR-0006: Immutable, versioned tax rule sets

Status: Accepted (2026-11-29)

## Decision

Tax rules are code in `packages/tax-engine/poland/rulesets/PL-YYYY-vN.ts` with metadata (form version, verified flag, sources, check dates, deadlines, assumptions). Published rule sets are never edited; fixes create a new revision. Snapshots reference the rule set and engine version. Details: [../tax/rule-versioning.md](../tax/rule-versioning.md).

## Consequences

Reports are reproducible years later; unsupported years fail loudly instead of silently reusing old field numbers.
