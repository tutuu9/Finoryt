# Revolut Personal

Checked 2026-11-29. Official help pages returned HTTP 403 to automated reading; facts below come from search-result snippets of the official page and must be confirmed on a real file. Real export: **pending file verification**.

## Official entry point

<https://help.revolut.com/help/profile-and-plan/managing-my-account/account-statement-per-chosen-currency/>

## What we know

- Statement per currency account: Home → Accounts → select currency → More (…) → Statement → timeframe + type → Generate.
- Types listed in the snippet: **PDF and Excel**. CSV appears only in community posts → **not supported until verified**.
- No official API for Personal accounts identified (Revolut Business API is a different product and is not used).

## Role in Finoryt

Revolut rows are **evidence**, never the tax event itself:

- card/bank payment for a crypto purchase (e.g. Bybit express buy) → links to the exchange acquisition event;
- transfer to an exchange → links to a fiat `DEPOSIT` on the exchange;
- transfer from an exchange → links to a fiat `WITHDRAWAL`.

A Revolut row does not say which crypto asset was bought or sold. Unmatched exchange-related rows are shown as "possible missing exchange history".

## Open items

- Real Excel column set, date format, timezone, fee columns, multi-currency layout.
- Whether the Excel export includes the counterparty name (needed for matching).
