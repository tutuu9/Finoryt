# NBP exchange rates

Checked 2026-11-29 — <https://api.nbp.pl/en.html>.

## API (confirmed-docs)

- Base: `https://api.nbp.pl/api/` — HTTPS only since 2025-08-01.
- Table **A** = mid rates (`mid`) — used for art. 11a conversions. Table B = mid rates of less common currencies; table C = bid/ask (not used).
- Single date: `/exchangerates/rates/a/{code}/{date}/`
- Range: `/exchangerates/rates/a/{code}/{startDate}/{endDate}/` — **max 93 days** per query.
- Last N: `/exchangerates/rates/a/{code}/last/{n}/`
- Format: JSON (default) or XML (`?format=` or `Accept`).
- No data for the date/range → **404**; invalid query → 400; too large → `400 Limit exceeded`.
- Fields: `table`, `currency`, `code`, `rates[].no` (table number), `rates[].effectiveDate`, `rates[].mid`.
- Data from 2002-01-02. Rate limits / terms of use: not stated.

## Rule applied (art. 11a ustawy o PIT; MF PIT-38 2025 brochure p.1)

Amounts in foreign currency are converted with the **NBP average rate from the last business day preceding** the day of revenue/cost.

### Algorithm (no holiday calendar needed)

1. Determine the event's local date in **Europe/Warsaw** (convert from source timezone first).
2. Request `/rates/a/{code}/{eventDate-10d}/{eventDate-1d}/`.
3. Take the rate with the **latest `effectiveDate` strictly before** the event date. Because NBP does not publish tables on weekends and public holidays, this automatically yields the last business day.
4. If the response is 404 or empty → mark the conversion as **missing rate** (calculation becomes preliminary). Never guess.
5. Store: original amount + currency, `mid`, `effectiveDate`, table `no`, source URL, fetch time, rule version.

PLN amounts need no conversion. A crypto price (e.g. BTC/EUR) and a fiat rate (EUR/PLN) are separate inputs.

### Implementation

`packages/integrations/src/nbp/rates.ts` — `NbpRateService.rateForEvent(currency, eventDate)` queries the 14 days before the event, picks the latest `effectiveDate` strictly before it, caches the fetched range (including "no table" days from 404s) and parses `mid` from the **source text** of the JSON (no float rounding). `prefetchYear` loads a year in ≤ 93-day chunks. Live-checked on 2026-11-29: EUR for 2026-01-02 → 251/A/NBP/2025 (4.2267); for 2026-01-07 → 002/A/NBP/2026 (4.2110).

### Portfolio values (not a tax rule)

`RatesRepository.lastKnown` returns the last published mid rate **on or before** a day and is used only for [portfolio values](../finance.md#prices). The tax conversion above needs a rate from before the event and is unchanged. Both store their rates in the same cache. Today's table is left out, so a stored day never changes. The first request asks for up to 93 days at a time from the first investment on. Rates exist since 2 January 2002, and earlier days return 404 (<https://api.nbp.pl/en.html>, checked 2026-12-24).

### Caching

Rates are immutable once published → cache permanently in `FxRate`, prefetch by 93-day windows per currency/year. Manual override requires reason + evidence and is audited.

## Open question

Which day is "the day of revenue" when the event time near midnight differs between UTC and Europe/Warsaw — we use the Warsaw local date (see [advisor questions](../tax/advisor-questions.md)).
