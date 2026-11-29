# @finoryt/api

NestJS 12 (ESM) REST API and background worker (pg-boss) for Finoryt.

| Entry | Purpose |
|---|---|
| `src/main.ts` | HTTP API under `/api/v1`, OpenAPI UI at `/api/docs` (off in production unless `API_DOCS=on`) |
| `src/worker/main.ts` | pg-boss worker (schema `pgboss` in the same PostgreSQL); jobs in `src/worker/jobs.ts` |

## Authentication (Better Auth 1.7.23, ADR-0008)

- Email + password; **public sign-up is disabled**. On first start with an empty database the API logs a one-time **setup token**; `POST /api/v1/setup {token, email, name, password}` creates the owner account. The token lives only in memory, is compared in constant time and is replaced after 10 wrong attempts.
- Better Auth routes under `/api/auth/*` (e.g. `POST /api/auth/sign-in/email`, `POST /api/auth/sign-out`). Session cookie `finoryt.session_token`: HttpOnly, SameSite=Lax, Secure when `PUBLIC_URL` is https. Sessions last 7 days, refreshed daily.
- Every `/api/v1` route needs a session unless marked `@Public()` (health, setup). State-changing requests must carry a trusted `Origin` (or `Referer`) — CSRF defence on top of SameSite cookies.
- Sign-in is rate limited (5 attempts per minute per client); Better Auth telemetry is disabled.

## Exchange accounts and credentials

- `GET/POST /api/v1/accounts`, `DELETE /api/v1/accounts/:id`, `PUT/DELETE /api/v1/accounts/:id/credentials`.
- Credentials are encrypted with AES-256-GCM (random IV, account id as AAD) using `CREDENTIALS_KEYS`; only a masked key is ever returned. OKX EU keys are rejected unless their permission is exactly `read_only`; Bybit EU and MEXC keys are marked "unverifiable".
- Foreign or unknown ids return 404. All changes are written to the audit log without secret values.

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
