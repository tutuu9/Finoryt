# Threat model (STRIDE, draft)

Assets: financial history, uploaded statements, documents, API credentials, reports, session cookies. Deployment: single-tenant or small multi-user instance on a home machine or public VPS behind a reverse proxy.

## Trust boundaries

Browser ↔ reverse proxy (TLS) ↔ API/worker ↔ PostgreSQL / file volume; worker → exchange APIs and NBP (egress).

## Threats and mitigations

| Area | Threat | Mitigation |
|---|---|---|
| File import | Malicious XLSX (zip bomb, XXE, huge sheets), CSV with millions of rows, regex DoS | Size limit (default 20 MB), row limit (200k), decompressed-size limit, parse in worker with timeout and memory cap, no macro/formula evaluation, vetted parser (see oss-landscape) |
| File import | Path traversal via filename | Store by generated ID, never by user filename |
| Export | CSV/formula injection (`=`, `+`, `-`, `@`, tab, CR) | Prefix with `'` on export for cells starting with those chars |
| Documents | IDOR — downloading another user's file/report | Ownership check in service layer for every ID; 404 for foreign IDs; tests per endpoint |
| Jobs | Job processes data of the wrong user | `userId` in job payload, re-verified; repositories require `userId` argument |
| API credentials | Leakage via DB dump/logs | AES-256-GCM envelope encryption with key from env/secret file (not in DB); masked in logs; read-only scope enforced and verified on connect (reject keys with trade/withdraw permissions where the API exposes them) |
| Integrations | SSRF via configurable URLs | Fixed allowlist of base URLs per adapter (`api.bybit.eu`, `eea.okx.com`, `api.mexc.com`, `api.nbp.pl`); no user-supplied URLs |
| Auth | Credential stuffing, session theft | Rate limiting, argon2/scrypt hashes (via auth lib), HttpOnly+Secure+SameSite cookies, CSRF tokens, session rotation, optional TOTP |
| Web | XSS from imported descriptions | React escaping, no `dangerouslySetInnerHTML`, strict CSP |
| VPS | Exposed DB/ports, no TLS | Compose exposes only the proxy; DB on internal network; docs for Caddy/Traefik HTTPS; secure headers (HSTS, CSP, X-Content-Type-Options) |
| Repudiation | User disputes a changed number | AuditLog for classifications, overrides, carry-forward, deletions |
| Privacy | Real data in public repo/demo/AI tools | `.gitignore`, CI forbidden-file check, gitleaks, synthetic fixtures only, policy in AGENTS.md |
| Backups | Unencrypted backup copies | Documented encrypted `pg_dump` + volume backup; restore test |
| Deletion | Deleting a document breaks a report's reproducibility | Snapshot stores inputs; UI warns which snapshots reference the document |
| Telegram chat | Amounts stored on Telegram servers (bot chats are not end-to-end encrypted) | Amounts hidden in chat by default (user opt-in); details only in the Mini App; exports not sent as chat files by default; sync failure notices name only the account and the reason |
| Telegram access | Anyone can message the bot | Only Telegram accounts linked via a single-use 10-minute code; others get a neutral reply; linking and unlinking audited |
| Mini App auth | Forged `initData` / replay | Server-side HMAC validation (`WebAppData` key derivation, constant-time compare), `auth_date` ≤ 1 h, never trust `initDataUnsafe`; then a normal session cookie |
| Secrets via chat | User pastes API keys into the chat | Bot never asks for keys; if a message looks like a key it is deleted when possible and the user is told to rotate it; keys only via the Mini App form |
| Bot token | Token leak allows impersonating the bot | Env only, never logged or stored in DB; rotation documented (BotFather /revoke) |
| Supply chain | Malicious dependency | Lockfile, Dependabot/Renovate, `pnpm audit` in CI, minimal deps, pinned GitHub Actions |
