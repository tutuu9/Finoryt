# ADR-0003: NestJS + Prisma + PostgreSQL

Status: Accepted (2026-11-29)

## Context

Maintainer experience: Node.js, NestJS, TypeScript, PostgreSQL, Prisma. Need relational integrity, `numeric` precision, transactional imports, JSON payload storage.

## Decision

- PostgreSQL (current supported major) — `numeric`, `timestamptz`, `jsonb`, unique constraints for idempotency.
- Prisma ORM with `Decimal` (decimal.js-based) for money; raw SQL allowed for `ON CONFLICT DO NOTHING` bulk inserts.
- NestJS for REST, validation (Zod schemas shared with the web app via `nestjs-zod` or equivalent), OpenAPI.

## Alternatives considered

Fastify + Drizzle (lighter) — rejected for now: less familiar, gains not needed at this scale.

## Consequences

Prisma's Decimal must never be converted to `number` (lint rule + review checklist).
