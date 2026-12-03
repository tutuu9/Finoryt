# ADR-0004: Decimal everywhere for money and quantities

Status: Accepted (2026-11-29)

## Decision

- Library: `decimal.js` (MIT) in domain packages; Prisma `Decimal` at the DB boundary (same underlying type).
- DB: quantities `numeric(38,18)`, fiat/PLN `numeric(20,2)` for stored field values, intermediate PLN conversions `numeric(24,8)` before rounding; FX `numeric(18,8)`.
- Parsing: strings only; locale-aware decimal separators handled in adapters; never `parseFloat`.
- JSON transport: decimals as strings.
- Rounding: only at points defined by the rule set (per-conversion 0.01 PLN half-up — assumption A1; tax base and tax due to full złoty, half-up).
- Parse monetary amounts and asset quantities with `parseMoney` and `parseQuantity` from `@finoryt/shared`. Their return types distinguish the two kinds of Decimal at domain boundaries. Exchange rates use `parseDecimal`.
- Use Decimal methods for arithmetic and comparison. TypeScript rejects binary numeric arithmetic on Decimal values, but it accepts relational operators (`<`, `>`, `<=`, `>=`): Decimal `valueOf()` returns a string, so `a < b` compares text. Use `.lt()`, `.gt()`, `.lte()`, `.gte()` or `.cmp()` instead. ESLint rejects direct `Number` calls, unary `+` and `.toNumber()` in the domain packages. Parse integer metadata with `Number.parseInt`.
