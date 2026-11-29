# @finoryt/api

NestJS 12 (ESM) REST API and background worker (pg-boss) for Finoryt.

| Entry | Purpose |
|---|---|
| `src/main.ts` | HTTP API under `/api/v1`, OpenAPI UI at `/api/docs` (off in production unless `API_DOCS=on`) |
| `src/worker/main.ts` | pg-boss worker (schema `pgboss` in the same PostgreSQL); jobs in `src/worker/jobs.ts` |

Conventions:

- Configuration from environment, validated with zod at startup (`src/config.ts`); invalid values are reported by name only.
- Errors are RFC 9457 `application/problem+json` with a stable `code`; unexpected errors return a generic 500.
- Constructor injection uses explicit `@Inject(TOKEN)` so tests do not depend on emitted type metadata.
- Every job payload carries `userId`; handlers re-check ownership.

## Local development

```powershell
pnpm install
pnpm db:up                       # PostgreSQL 17 on 127.0.0.1:5432 (compose.dev.yaml)
Copy-Item .env.example .env
pnpm build
pnpm db:migrate                  # prisma migrate deploy
pnpm dev:api                     # http://127.0.0.1:3000/api/v1/health
pnpm dev:worker
```

## Tests

`pnpm test` runs HTTP tests with a fake database and, when Docker is available, integration tests against PostgreSQL via Testcontainers (migrations, idempotency constraints, decimal round-trip, cascade delete, pg-boss job). In CI the integration tests are mandatory.
