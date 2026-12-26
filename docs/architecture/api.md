# REST API model

For the additional personal finance routes and authorization boundaries, see [the implementation overview](../../ARCHITECTURE.md#request-paths) and the [finance controller](../../apps/api/src/finance/finance.module.ts).

`POST /api/v1/finance/report` includes `reconciliations` for groups touching the month. Send `PUT /api/v1/finance/reconciliations` with `{key, accepted, keepId?}` to record a decision. A duplicate confirmation requires a keeper from the group. Rejecting a match releases its members. One-to-one decisions continue to use `PUT /api/v1/finance/transfers`. All membership and amount checks run on the server.

## Scenarios, balances, prices and portfolio

All paths start with `/api/v1/finance`. Changes are audited without amounts or prices. The [guide](../finance.md) explains the rules behind the numbers.

| Endpoint | Purpose |
|---|---|
| `POST /report {month}` | Also returns `scenarios` with their forecast and first month below zero, `balances` with status and difference, and wallets with `balance` and `checkedOn` |
| `POST /scenarios`, `PUT /scenarios/{id}`, `DELETE /scenarios/{id}` | `{name, currency, monthlyIncome, monthlyExpenses, once, months}`. Names are unique per user. 409 `SCENARIO_NAME_TAKEN` or `SCENARIO_LIMIT` (20) |
| `PUT /balances`, `DELETE /balances/{id}` | `{accountId, asset, date, amount}`. One balance per account, asset and day. An entered value replaces a statement value |
| `POST /statements/{accountId}` | The preview also returns `balances` with the result of the running balance check per currency |
| `POST /portfolio {month, currency}` | Value, net invested, holdings, chart points, returns per period, quantity adjustments and price warnings in PLN, EUR or USD. `portfolio` is null without investments. `ratesAvailable` is false when NBP did not answer |
| `PUT /prices {asset, date, price, currency}` | Enters or corrects one closing price |
| `DELETE /prices/{asset}/{date}`, `DELETE /prices/{asset}` | Removes one price or all prices of an asset |
| `POST /prices/import {content, target?}` | Base64 CSV. 400 `INVALID_ROW_n` or `INVALID_TABLE`. Returns `{stored, manual, skipped}` |
| `POST /prices/update` | Downloads missing daily closes of the user's coins from OKX EU. Returns `{stored, missing, pending}`. 409 `UPDATE_RUNNING` while another update of the same user runs |

Dates are calendar days in Poland and cannot lie in the future. Invalid input returns 400 `INVALID_INPUT`, and IDs of another user return 404.

## Conventions and planned resources

`/api/v1`, JSON, OpenAPI generated from NestJS decorators. Session cookie (HttpOnly, Secure, SameSite=Lax) + trusted Origin or Referer check for mutations. All resources are implicitly scoped to the current user; IDs from another user return 404.

Decimal values are serialized as **strings** (`"4215.21"`), never JSON numbers.

| Resource | Endpoints |
|---|---|
| Tax years | `GET/POST /tax-years`, `GET /tax-years/{year}` (status, coverage, blockers, next deadline); `GET /tax-years/{year}/completeness` (covered days and problems per exchange account, operations to review, unknown assets) |
| Sources & accounts | `GET/POST /sources`, `POST /sources/{id}/accounts`, `DELETE /sources/{id}`; `PATCH /accounts/{id}` `{autoSync}` (scheduled sync on or off) |
| Imports | `POST /imports` (multipart) → preview; `POST /imports/{id}/confirm`; `GET /imports/{id}` (stats, row errors); `GET /imports` |
| Events | `GET /events?year=&type=&status=&q=&sort=&page=`; `GET /events/{id}` (legs, raw records, classification history, documents, FX); `POST /events` (manual); `POST /events/{id}/adjustments` |
| Classification | `POST /events/{id}/classification` `{taxKind, reason}` |
| Review queue | `GET /review?year=`; `POST /review/{id}/resolve` |
| Matching | `GET /matches?status=SUGGESTED`; `POST /matches/{id}/confirm` / `reject` |
| Documents | `POST /documents` (multipart, linked to event); `GET /documents/{id}/download`; `DELETE /documents/{id}` (returns impact on snapshots) |
| FX | `GET /fx/rates?currency=&date=`; `POST /legs/{id}/fx-override` `{mid, reason, documentId}` |
| Carry-forward | `GET/POST /tax-years/{year}/carry-forward` |
| Calculation | `POST /tax-years/{year}/calculate` → job; `GET /tax-years/{year}/snapshots`; `GET /snapshots/{id}` (fields + explanations + blockers) |
| Exports | `POST /snapshots/{id}/exports` with `kind` = `SUMMARY` or `DETAIL_CSV`; `GET /exports/{id}/download` |
| Calendar | `GET /calendar?year=`; `PATCH /reminders/{id}` (offsets, done) |
| Notifications | `GET /notifications`, `POST /notifications/{id}/read` |
| Account data | `POST /me/export` (full data export), `DELETE /me` |

Errors: RFC 9457 problem+json with a stable `code` (e.g. `IMPORT_UNSUPPORTED_FORMAT`, `FX_RATE_MISSING`) for localized UI messages.
