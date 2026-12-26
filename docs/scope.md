# Scope

## Product boundary

The web and Mini App include [personal finances](finance.md) under [ADR-0013](adr/0013-personal-finance.md) and [ADR-0014](adr/0014-portfolio-value.md). Account history, stocks, ETFs, spending, subscriptions, goals, reserves, local suggestions, saved scenarios, stated balances, and the value and returns of the investments are separate from tax eligibility.

Finoryt prepares the **virtual-currency part of PIT-38** (część E and F, art. 30b ust. 1a ustawy o PIT) for an individual Polish tax resident. It covers: importing operations, FX rates, reconciliation with bank payments, supporting documents, calculation, report and tax reminders. The user files the return themselves via Twój e-PIT / e-Deklaracje.

### In scope (MVP)

- **Primary interface: Telegram** — chat bot (summary, sync, review count, reminders, settings) + Telegram Mini App (the web app inside Telegram) for tables, review, keys and exports ([ADR-0011](adr/0011-telegram-primary-interface.md)). The web app also works in a normal browser.
- Tax-year workspace (2026 primary; 2025 as reference year).
- File import for Bybit EU, OKX EU, MEXC; Revolut Personal and ZEN.COM Personal statements as payment evidence.
- Manual entry for gaps (external sale, crypto payment, P2P with evidence).
- Review queue for ambiguous operations; manual reclassification with reason and audit history.
- NBP table A mid rates, cached, with the exact table used stored per conversion.
- Tax engine (`packages/tax-engine/poland`) — deterministic, versioned rules.
- PIT-38 summary screen (Polish field names), downloadable summary + detailed CSV.
- Carry-forward of excess costs (poz. 40 → next year's poz. 38): from a previous Finoryt calculation or manual entry.
- Tax calendar with in-app reminders (filing window, payment deadline, "download statements", "review gaps").
- PL/EN UI, light/dark/system theme.
- Self-hosting with `docker compose up -d`.

### Post-MVP

Read-only API sync for more sources, PDF/XLSX export, ICS export, PWA, additional sources and tax years. A price service for shares and funds, scheduled price updates and a net-worth total are not planned.

### Out of scope

Securities tax, dividend tax, PIT-8C reconciliation, net-worth analytics, business crypto activity (PIT-B); filing on the user's behalf; any write operation on exchanges/banks; storing seed phrases or private keys.

## First end-to-end scenario (acceptance criteria)

The first implemented exchange path uses OKX EU sync under [ADR-0010](adr/0010-api-first-exchanges.md). Its browser coverage is described in the [testing strategy](testing-strategy.md#browser-tests). The criteria below describe the file-import path.

"One official export of one exchange → operations → review → calculation → PIT-38 summary" is accepted when:

1. A user creates tax year 2026 and uploads one supported export file of the first adapter (see [first-adapter.md](first-adapter.md)) containing synthetic buys, sells, fees and a deposit.
2. The import report shows: rows parsed, rows imported, duplicates skipped, rows rejected with reason and line number. Re-uploading the same file imports 0 new rows.
3. Each imported row produces a normalized event linked to its raw record; fiat legs get an NBP rate from the last business day before the event date, with table number stored.
4. Deposits/transfers are **not** classified as acquisition or revenue; they appear as "needs review" only if ambiguous.
5. The user can reclassify one event with a reason; the change is visible in the event history and the calculation updates.
6. The tax engine outputs poz. 36–45 for verified 2025 rules. Provisional 2026 results use semantic fields only. Each amount links to contributing events.
7. If any event is unreviewed or a rate is missing, the summary is marked **preliminary** with the list of blockers.
8. The user downloads the summary and a detail CSV; totals in the CSV reconcile to the summary; CSV cells are formula-escaped.
9. All of the above runs in Docker Compose on a clean machine, UI in PL and EN.
