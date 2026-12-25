# Finoryt documentation

Stage: **Working application and personal finance expansion**. See [architecture and baseline audit](../ARCHITECTURE.md), [formats and demo](finance.md) and [current tasks](../TASKS.md). Research notes and draft API diagrams describe earlier plans where they differ from the implementation.

## Index

| Area | Document |
|---|---|
| Scope & first end-to-end scenario | [scope.md](scope.md) |
| Personal finance guide: files, matching, balances, scenarios, portfolio and returns | [finance.md](finance.md) |
| Source × operation × format × period × API matrix | [sources-matrix.md](sources-matrix.md) |
| Per-source integration notes | [integrations/](integrations/README.md) |
| Polish tax rules (crypto) | [tax/poland-rules.md](tax/poland-rules.md) |
| PIT-38 fields per year | [tax/pit-38-fields.md](tax/pit-38-fields.md) |
| Rule-set versioning | [tax/rule-versioning.md](tax/rule-versioning.md) |
| Reference calculations (expected values) | [tax/reference-calculations.md](tax/reference-calculations.md) |
| Questions for a tax advisor | [tax/advisor-questions.md](tax/advisor-questions.md) |
| Architecture overview & data flow | [architecture/overview.md](architecture/overview.md) |
| Database model | [architecture/data-model.md](architecture/data-model.md) |
| REST API model | [architecture/api.md](architecture/api.md) |
| Architecture Decision Records | [adr/](adr/README.md) |
| Threat model | [security/threat-model.md](security/threat-model.md) |
| Testing strategy | [testing-strategy.md](testing-strategy.md) |
| Repository layout & CI | [repo-and-ci.md](repo-and-ci.md) |
| Open-source landscape & libraries | [research/oss-landscape.md](research/oss-landscape.md) |
| First adapter & implementation order | [first-adapter.md](first-adapter.md) |
| Public release constraints | [release-constraints.md](release-constraints.md) |
| Roadmap | [roadmap.md](roadmap.md) |
| Backlog (draft GitHub issues) | [backlog/](backlog/README.md) |

## Verification status vocabulary

Every external fact in these docs carries one of:

- **confirmed-docs** — stated in an official source (link + check date).
- **verified-file** — checked against a real export (structure only; the file itself is never committed).
- **unconfirmed** — not found in official sources, or sources disagree. Must not drive calculations without review.

All web sources in this stage were checked on **2026-11-29** unless stated otherwise.
