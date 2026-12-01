# @finoryt/web

Next.js 16 web app — also the **Telegram Mini App** (ADR-0011). Mobile-first; follows the Telegram theme inside Telegram and the system theme in a browser.

- `/api/*` is proxied to the API (`API_URL`, default `http://127.0.0.1:3000`), so session cookies are first-party.
- Sign-in: inside Telegram via the Mini App `initData` (`/api/auth/sign-in/telegram`, validated on the server); in a browser with email + password.
- PL/EN via next-intl (saved `locale` cookie → browser language → Polish). Official PIT-38 field names stay Polish.
- Screens: PIT-38 summary (`/`, `?year=`) with recalculation, blockers and review count; review queue (`/review`) with manual decisions.
- The deadlines panel downloads the selected tax year's `.ics` file for calendar import. Dates are all-day Polish calendar dates and unverified deadlines include a note in the file.

```powershell
pnpm dev:api        # API on :3000 (see apps/api/README.md)
pnpm dev:web        # web on :3001
```

For the Mini App the instance must be served over HTTPS on a public domain; the bot shows "App" / "To review" buttons only when `PUBLIC_URL` is https.
