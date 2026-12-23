# ADR-0005: One RawRecord → Event model for files and APIs

Status: Accepted (2026-11-29)

## Context

The same trade may arrive from a file export and later from an API sync, or from overlapping exports.

## Decision

Every source record (file row or API item) is stored as an immutable `RawRecord` (exception since 2026-12-22: a pending record without an operation is replaced by its newer state, see [data-model](../architecture/data-model.md#corrections-and-audit)) with `origin`, payload, original time string and an idempotency key. Adapters map RawRecords to the common `Event`+`Legs` shape. External IDs are the preferred key so that file and API copies collapse to one event.

## Consequences

- Adapters for file and API of the same source share the mapping code.
- When a source's file export and API use different IDs, the adapter must document a cross-key (e.g. OKX order ID + fill time) or rely on suggested duplicate matches.
