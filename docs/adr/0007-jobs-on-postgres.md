# ADR-0007: pg-boss on PostgreSQL instead of Redis/BullMQ for MVP

Status: Accepted (2026-11-29) — implemented with pg-boss 12 (`apps/api/src/worker`), schema `pgboss` in the application database.

## Context

Jobs: imports, recalculation, exports, rate prefetch, reminders. Volume per instance is tiny (one household). Redis adds a container, memory and a backup concern.

## Decision

Use pg-boss (MIT; verify current version and license at implementation) with the existing PostgreSQL. Jobs carry `userId`; handlers re-check ownership. Revisit BullMQ + Redis if job throughput or scheduling features become a bottleneck.

## Consequences

One less service on a 2 GB VPS; job state is included in the normal DB backup.
