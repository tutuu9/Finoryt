# ADR-0004: Decimal everywhere for money and quantities

Status: Accepted (2026-11-29)

## Decision

- Library: `decimal.js` (MIT) in domain packages; Prisma `Decimal` at the DB boundary (same underlying type).
- DB: quantities `numeric(38,18)`, fiat/PLN `numeric(20,2)` for stored field values, intermediate PLN conversions `numeric(24,8)` before rounding; FX `numeric(18,8)`.
- Parsing: strings only; locale-aware decimal separators handled in adapters; never `parseFloat`.
- JSON transport: decimals as strings.
- Rounding: only at points defined by the rule set (per-conversion 0.01 PLN half-up — assumption A1; tax base and tax due to full złoty, half-up).
- ESLint: forbid `Number(`, `parseFloat`, arithmetic operators on values typed `Money`/`Quantity` (branded types).
