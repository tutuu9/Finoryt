# ADR-0002: pnpm workspaces monorepo; Turborepo deferred

Status: Accepted (2026-11-29)

## Context

Several packages + two apps. Build orchestration tools add config and cache semantics.

## Decision

pnpm workspaces with `pnpm -r` scripts and TypeScript project references. Add Turborepo only when CI time for the full pipeline exceeds ~5 minutes or caching becomes necessary.

## Consequences

Fewer dependencies at start; switching to Turborepo later is additive (a `turbo.json` over existing scripts).
