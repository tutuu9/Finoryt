# ADR-0001: Modular monolith with framework-free domain packages

Status: Accepted (2026-11-29)

## Context

Single-maintainer open-source project, self-hosted on 2 vCPU / 2–4 GB RAM. The tax engine must be reproducible and testable without a database.

## Decision

One deployable API (NestJS) + worker entry point + web (Next.js) + PostgreSQL. Domain code (`ledger`, `tax-engine/poland`, `shared`) is plain TypeScript with no framework imports, enforced by an ESLint import-boundary rule.

## Consequences

- Simple deploy (3 containers + db), one migration path.
- Tax engine unit tests run in milliseconds; can be published as a library later.
- Splitting into services later is possible along package boundaries but not planned.
