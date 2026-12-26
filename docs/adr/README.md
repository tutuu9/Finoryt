# Architecture Decision Records

Format: Context → Decision → Consequences. Status: Proposed / Accepted / Superseded.

| # | Title | Status |
|---|---|---|
| [0001](0001-modular-monolith.md) | Modular monolith with framework-free domain packages | Accepted |
| [0002](0002-monorepo-pnpm.md) | pnpm workspaces monorepo; Turborepo deferred | Accepted |
| [0003](0003-backend-stack.md) | NestJS + Prisma + PostgreSQL | Accepted |
| [0004](0004-decimal-policy.md) | Decimal everywhere for money and quantities | Accepted |
| [0005](0005-shared-raw-event-model.md) | One RawRecord → Event model for files and APIs | Accepted |
| [0006](0006-rule-set-versioning.md) | Immutable, versioned tax rule sets | Accepted |
| [0007](0007-jobs-on-postgres.md) | pg-boss on PostgreSQL instead of Redis/BullMQ for MVP | Accepted |
| [0008](0008-auth.md) | Better Auth, self-hosted sessions | Accepted |
| [0009](0009-license-mit.md) | MIT license | Accepted |
| [0010](0010-api-first-exchanges.md) | API-first for exchanges, files for banks | Accepted |
| [0011](0011-telegram-primary-interface.md) | Telegram bot + Mini App as the primary interface | Accepted (scope limits superseded by 0013 and 0014) |
| [0012](0012-bybit-orc-in-app-sync.md) | Bybit EU sync via Python and pyarrow | Revised |
| [0013](0013-personal-finance.md) | Personal finances alongside the crypto tax ledger | Accepted |
| [0014](0014-portfolio-value.md) | Portfolio value, returns and stated balances | Accepted |
