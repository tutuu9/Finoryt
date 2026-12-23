# REST API model (draft)

`/api/v1`, JSON, OpenAPI generated from NestJS decorators. Session cookie (HttpOnly, Secure, SameSite=Lax) + CSRF token for mutations. All resources are implicitly scoped to the current user; IDs from another user return 404.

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
