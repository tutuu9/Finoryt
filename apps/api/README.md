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

- `GET/POST /api/v1/accounts`, `PATCH/DELETE /api/v1/accounts/:id`, `PUT/DELETE /api/v1/accounts/:id/credentials`.
- Credentials are encrypted with AES-256-GCM (random IV, account id as AAD) using `CREDENTIALS_KEYS`; only a masked key is ever returned. OKX EU keys are rejected unless their permission is exactly `read_only`; Bybit EU and MEXC keys are marked "unverifiable".
- Foreign or unknown ids return 404. All changes are written to the audit log without secret values.

For encryption key rotation, stop the API and worker. Add the new highest-version key to `CREDENTIALS_KEYS` alongside all keys still needed to read stored credentials. From the repository root, run `pnpm build` and then `pnpm credentials:rotate` with the usual API environment. The command reports the number of updated credentials. If it fails partway through, keep the same keyring and retry after correcting the error. Rows already using the highest-version key are skipped. Restart the API and worker with the new key configured.

## In-app sync (OKX EU, Bybit EU, MEXC)

- `POST /api/v1/accounts/:id/sync` (202) creates a `SyncRun` and queues job `sync.account` (pg-boss, `singletonKey` = account, 2 retries with backoff). At most one queued/running run per account — enforced by the partial unique index `SyncRun_one_active_per_account` (409 `SYNC_ALREADY_RUNNING`). Runs stuck for over 2 hours are released as `STALE`.
- The worker re-checks that run, account and user match the job, decrypts the credential, runs the read-only sync of the account's source, then writes raw records (`createMany … skipDuplicates`), new events with legs and a rule classification per chunk in one transaction. Retrying or re-syncing never duplicates data.
- A raw record that has not produced an operation yet (e.g. a deposit still waiting for confirmations) is updated when the exchange reports a newer state. A record that already backs an operation is never changed.
- Incremental: a new run starts at the end of the last completed run minus 7 days (first run: OKX EU 2021-02-01, Bybit EU account registration, MEXC 2024-10-01). MEXC always re-reads at least the last 89 days of deposits and withdrawals.
- Status `SUCCEEDED`, `PARTIAL` (a dataset failed or rows could not be parsed — listed in `stats.issues`; `stats.unmapped` counts the unreadable records of the whole stored history), or `FAILED` with `errorCode` / `errorMessage` (exchange error text, never secrets). `KEY_REJECTED` means that the exchange no longer accepts the key (expired, removed, wrong IP address or permissions), `KEY_NOT_READ_ONLY` that an OKX key can do more than read; both need a new key. Other exchange errors are `EXCHANGE_ERROR`.
- `GET /api/v1/accounts/:id/sync-runs`, `GET /api/v1/sync-runs/:id`, `GET /api/v1/accounts/:id/coverage` (covered period and stored record count per dataset, plus source limitations such as "spot fills only for 3 months").
- Other sources: 422 `SOURCE_SYNC_NOT_SUPPORTED`. Limits per exchange: [OKX EU](../../docs/integrations/okx-eu.md), [Bybit EU](../../docs/integrations/bybit-eu.md), [MEXC](../../docs/integrations/mexc.md).

## Automatic sync

The worker runs `sync.schedule` every hour (at minute 17, `src/sync/auto-sync.ts`). It queues the normal `sync.account` job for each account with a stored key that is due, so the guarantees above apply unchanged: one active run per account, ownership re-check, idempotent writes. The decision depends only on the run journal; a missed or repeated tick does no harm.

| Source | Interval | API returns trades for |
|---|---|---|
| MEXC | 1 day | 30 days |
| OKX EU | 7 days | 89 days |
| Bybit EU | 7 days | whole history |

- The interval counts from the last complete sync, manual or automatic. The first automatic sync starts an hour after the key was stored.
- After a failed or incomplete sync (a dataset could not be downloaded) the next attempt follows in 1 h, 4 h, 16 h, … but never later than the interval.
- When the exchange rejects the key twice in a row (`KEY_REJECTED`, `KEY_NOT_READ_ONLY`), automatic sync pauses until a new key is stored or a manual sync succeeds.
- Per tick and exchange at most five accounts are queued, five minutes apart; the rest wait for the next tick. The worker processes one sync at a time.
- `PATCH /api/v1/accounts/:id {autoSync}` turns it off or on for one account (default: on). Accounts with a key return `autoSync: {enabled, intervalDays, paused}`. Runs have `trigger` = `USER` or `SCHEDULE`; the audit log names `scheduler` as the actor.
- When an automatic sync fails, linked Telegram users get one message per reason until the next complete sync or new key. It is claimed in `ReminderDelivery` before sending; if sending fails, the next tick tries again. It contains the account name, the reason and what to do, never amounts, keys or exchange messages. The switch for deadline reminders does not affect it.

## PIT-38 calculation and snapshots

- `POST /api/v1/tax-years/:year/calculate` (201): active events whose Europe/Warsaw date falls in the year + their current classification → NBP table A rates (last business day before the event; cached permanently in `FxRate`, queried days in `FxCoverage`, today never marked as checked) → `@finoryt/tax-engine` → immutable `ReportSnapshot` with the full engine input, result, rule set, engine version and input hash. Synchronous for now (a year needs at most a few NBP requests).
- `GET /api/v1/tax-years/:year/summary` — latest snapshot: fields with Polish labels, field numbers (hidden for provisional years), explanations with entry ids for drill-down, blockers (review items, missing rates, provisional rule set), warnings and `stale` (operations, classifications or carry-forward changed after the snapshot).
- `GET /api/v1/tax-years/:year/snapshots`, `GET /api/v1/snapshots/:id`, `GET /api/v1/snapshots/:id/verify` (recomputes from the stored input and compares hash and fields).
- Years without a rule set (e.g. 2027) → 422 `UNSUPPORTED_YEAR`. Carry-forward rows (`CarryForward`, from the previous year) are passed to the engine; their API comes with #34.

## Completeness

- `GET /api/v1/tax-years/:year/completeness` — for each exchange account: days of the year covered by completed syncs, and `problems`. Also the number of operations to review and the assets that are not qualified as virtual currencies. It is computed on request and never changes a calculation or its status.
- Coverage is conservative: Europe/Warsaw calendar days, only completed syncs, without partly covered days, and never further back than the exchange API returns trades (OKX EU 89 days, MEXC 30 days, Bybit EU whole history).

| Problem | Meaning | What helps |
|---|---|---|
| `NEVER_SYNCED`, `LAST_SYNC_FAILED`, `LAST_SYNC_INCOMPLETE` | no complete download | sync again |
| `SYNC_OUTDATED` | days after the last completed sync that the API still returns (current year: only when longer than 14 days) | sync again |
| `TRADES_NOT_COVERED` | days the API no longer returns trades for | add the operations manually |
| `RECORDS_NOT_MAPPED` | stored records that cannot be read as operations | add the operations manually |

`TRADES_NOT_COVERED` stays visible after a manual entry: Finoryt cannot tell whether every trade of that period was added.

## Operations and review

- `GET /api/v1/events?year=&type=&review=&accountId=&asset=&q=&sort=&page=&pageSize=` — paginated operations (max 100 per page) with legs and the current classification.
- `GET /api/v1/review` — operations whose current classification is `NEEDS_REVIEW`, plus counts per rule.
- `GET /api/v1/events/:id` (URL-encode the id) — legs, raw records, full classification history, and the PLN amounts / NBP rates applied in the latest calculation of that year.
- `POST /api/v1/events/:id/classification {kind, reason, lines?}` — manual decision (reason required; taxable kinds need explicit lines or reuse the rule's lines); `POST /api/v1/events/:id/classification/reset {reason}` — back to the rule.
- Classifications are append-only: a decision supersedes the current row (history kept) and is written to the audit log with before/after. A partial unique index (`Classification_one_current_per_event`) guarantees one current classification even under concurrent decisions (409 `CLASSIFICATION_CHANGED`).

## Telegram bot (ADR-0011)

- Third entry point `src/bot/main.ts` (`pnpm --filter @finoryt/api start:bot`), grammY 1.46.0, long polling (no public port). Needs `TELEGRAM_BOT_TOKEN` (never logged or stored) and the usual `DATABASE_URL` etc.; set `TELEGRAM_BOT_USERNAME` in the API for deep links.
- Linking: `POST /api/v1/telegram/link-code` returns a one-time code (10 min, stored as SHA-256 only) and a `t.me/<bot>?start=<code>` deep link; `/start <code>` or `/link <code>` in the bot links the account. `GET/DELETE /api/v1/telegram/link`, `/unlink` in the bot. Linking is audited; one active link per Telegram account (partial unique index).
- Menu (`/start` when linked): PIT-38 summary of the latest snapshot (status, stale flag, revenue, costs of the year and prior years, income, carry-forward, tax due, review count) with buttons PIT-38 · Recalculate · Exchanges (last run per account, sync button) · Settings (amounts shown/hidden, tax year, PL/EN). Amounts are hidden by default; Polish formatting `4 850,00 zł`; official field names in Polish. Operations/review/keys/export screens open in the Mini App (#57).
- Mini App sign-in: with `TELEGRAM_BOT_TOKEN` set in the API, `POST /api/auth/sign-in/telegram {initData}` (Better Auth plugin) validates the Mini App `initData` per core.telegram.org (HMAC with the `WebAppData`-derived key, constant-time compare, `auth_date` ≤ 1 h), looks up the linked user and sets the normal session cookie; 10 attempts per minute. Unlinked, tampered or expired data → 401.
- Only private chats with linked accounts get answers; others get a neutral reply. 20 messages/minute per Telegram user. Messages that look like API keys are deleted with a warning; message contents are never logged.

## Tax calendar and reminders

- `GET /api/v1/calendar?year=` — download statements (15 Jan), filing window opens, review operations (30 days before the deadline), filing deadline, payment deadline. Dates come from the rule-set metadata (official source per year; 2026 flagged unverified) — never computed by a generic business-day rule.
- The worker runs `reminders.daily` at 09:00 Europe/Warsaw (when `TELEGRAM_BOT_TOKEN` is set) and messages linked users 30, 7 and 1 days before and on the day. Each reminder is claimed in `ReminderDelivery` before sending (idempotent; a failed send is retried next day). No amounts in reminders. Users can switch reminders off in the bot settings.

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
