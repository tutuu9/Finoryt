# @finoryt/web

Next.js 16 web app and **Telegram Mini App** (ADR-0011). The system theme follows Telegram inside the Mini App and the device preference in a browser.

- `/api/*` is proxied to the API (`API_URL`, default `http://127.0.0.1:3000`), so session cookies are first-party.
- Sign-in: inside Telegram via the Mini App `initData` (`/api/auth/sign-in/telegram`, validated on the server); in a browser with email + password.
- The header or, on a phone, the bar at the bottom leads to PIT-38, Finances, Operations and Accounts. The chosen tax year is kept between them. `components/app-shell.tsx` checks the session once for all pages; when the API answers 401 later, the sign-in form opens again.
- Language, theme and sign-out are under **Settings**. Language and theme are also available before sign-in. The browser remembers the selected language and the system, light or dark theme. The initial language follows next-intl's cookie and browser detection, with Polish as the fallback. Official PIT-38 field names stay Polish.
- The PIT-38 summary groups the reasons why a result is preliminary and links each one to the place where it can be resolved. **Exchange data** shows the covered days of each exchange account, what is missing, and assets that are not confirmed as virtual currencies.
- Open a blocker or an included amount on the PIT-38 summary (`/?year=2025`) to inspect the operation and its history. The saved calculation stays unchanged until you recalculate.
- Filter `/operations` by account, type, status or search text. Links can preset `type`, `review` and `q`, e.g. `/operations?year=2025&review=NEEDS_REVIEW&q=USDT`. The operations list and `/review` queue show 50 items per page. Dates used for tax years follow Warsaw time.
- Change a classification from either the queue or an active operation's detail page. Pick a classification, give a reason and enter all applicable amounts (up to 20 lines). The new decision replaces the previous set of lines. Use the reset form to restore the automatic classification.
- On `/accounts`, each account with a key has a switch for the automatic sync and shows when it is paused because the exchange rejects the key. Automatic runs are marked in the run list.
- On `/accounts`, key entry requires HTTPS. Expand sync coverage for stored counts, observed date ranges and adapter limits. The range can contain gaps. Datasets without dates still show counts.
- `/finance` has five tabs: report, activity, reconcile, plans and portfolio. The month applies to all of them. Rules and definitions are in the [finance guide](../../docs/finance.md). Amounts are printed from the decimal text of the API through `Intl` (`lib/format.ts`) and converted to a number only for chart geometry.
- In the Mini App, the [Telegram BackButton](https://core.telegram.org/bots/webapps#backbutton) follows the on-screen back link, including on direct launches. The main sections have no back link: there it leads to PIT-38. The layout uses the SDK's stable viewport height and safe-area insets.
- The deadlines panel downloads the selected tax year's `.ics` file for calendar import. Dates are all-day Polish calendar dates and unverified deadlines include a note in the file.

## Interface rules

- Colours are the variables in `app/globals.css`, used through Tailwind names such as `bg-card`, `text-muted` and `border-line`. Status colours are mixed with the text colour, so they also stay readable on a Telegram theme.
- Buttons, fields, cards, badges, notices, loading and error states come from `components/ui.tsx`.
- Codes from the API (`TRADE`, `NEEDS_REVIEW`, `KEY_REJECTED`) get their text from `codes` in `messages/*.json` through `useCode()`. A code without a text is shown as it is.
- Amounts, quantities and dates go through `lib/format.ts`. Times are Warsaw time.
- The [Geist](https://github.com/vercel/geist-font) font (SIL Open Font License 1.1) is served by the app itself. No request goes to a font service.
- Reasons of the automatic classification come from the API and are in English only.

```powershell
pnpm dev:api        # API on :3000 (see apps/api/README.md)
pnpm dev:web        # web on :3001
```

For the Mini App the instance must be served over HTTPS on a public domain; the bot shows "App" / "To review" buttons only when `PUBLIC_URL` is https.
