# ADR-0011: Telegram bot + Mini App as the primary interface

Status: Accepted (2026-11-29) — decided by the maintainer. Supersedes the "Telegram is an optional post-MVP add-on" part of the original scope. Point 3 of the decision is superseded by [ADR-0013](0013-personal-finance.md) and [ADR-0014](0014-portfolio-value.md) (2026-12-24).

## Context

The maintainer's main idea is to use Finoryt from Telegram (mock-up: a "financial report" message with a button menu). Chats with bots are not end-to-end encrypted: every message, including amounts, is stored on Telegram's servers. Heavy screens (review queue with manual amounts, operation tables, API-key entry) do not fit a chat.

Official facts (core.telegram.org, checked 2026-11-29):

- Mini Apps receive `initData`; the backend must validate it: secret = HMAC-SHA256(key = `"WebAppData"`, message = bot token); `hash` = hex HMAC-SHA256 of the data-check-string (all fields except `hash`, sorted, `key=value` joined by `\n`). `auth_date` can be checked for freshness. `initDataUnsafe` must not be trusted.
- Mini Apps open from a `web_app` inline button or the menu button (`setChatMenuButton`).
- Updates arrive either by long polling (`getUpdates`) or by webhook (HTTPS, ports 443/80/88/8443) — mutually exclusive.

## Decision

1. **Two Telegram front ends over the existing REST API** (no business logic in the bot):
   - **Chat bot** (`apps/bot`, grammY 1.46.0 — newer releases were less than two weeks old): short PIT-38 summary, sync trigger and status, review count, reminders, settings, buttons that open the Mini App.
   - **Mini App** = the Next.js web app (`apps/web`, #11) opened inside Telegram; the same app also works in a normal browser. Tables, review decisions, manual operations, API keys, exports and the full PIT-38 summary live here — data goes directly from the user's server to the device, not through chat messages.
2. **Hosting: VPS with a domain and HTTPS** (Mini Apps need a public HTTPS URL). The bot uses **long polling** (outbound only, no inbound port needed); webhook can be added later.
3. **Scope stays PIT-38 only**: no portfolio market value or capital analytics (mock-up buttons "Portfel"/"Analityka" are dropped for the MVP).
4. **Security rules**
   - Access only for Telegram accounts **linked** to a Finoryt user via a one-time code (10 minutes, single use) generated in the web app or by the first-run setup; any other Telegram user gets a neutral reply and nothing else.
   - Mini App sign-in: validate `initData` (HMAC, constant-time compare, `auth_date` ≤ 1 hour) → linked user → normal Finoryt session cookie. `initDataUnsafe` is never used server-side.
   - **Exchange API keys are never sent as chat messages** — only through the Mini App/web form over HTTPS.
   - **Amounts are hidden in chat by default**; the user can enable them in settings (stored per user). Exports are delivered as downloads in the Mini App, not as chat documents, unless the user explicitly asks.
   - `TELEGRAM_BOT_TOKEN` comes from the environment, is never logged and never stored in the database.
5. Reminders (#37) are delivered by the bot as the primary channel.

## Consequences

- New work: bot app, account linking, Mini App authentication, bot menus and notifications; the web app is built mobile-first for the Telegram viewport.
- A VPS with a domain is required for the Mini App; the chat bot alone also works from a home PC.
- Telegram becomes a processor of whatever the user chooses to show in chat; this is documented in SECURITY.md and the privacy notes.
