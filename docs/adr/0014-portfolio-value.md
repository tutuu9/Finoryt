# ADR-0014 – Portfolio value, returns and stated balances

Status: Accepted, 2026-12-24. Requested by the maintainer. Supersedes point 3 of [ADR-0011](0011-telegram-primary-interface.md) ("no portfolio market value or capital analytics") and extends [ADR-0013](0013-personal-finance.md).

## Context

The ledger knows quantities and cash, but no prices and no balances. Two questions stay open for the user: is the imported history complete, and how do the investments perform. An answer must not touch PIT-38, must not send financial data to third parties, and must not present a guess as a fact.

## Decision

1. **Value the investments only.** The portfolio holds crypto and securities, without cash. Buying adds money to it, selling takes money out. A salary or a deposit therefore never looks like a profit. A net-worth total stays out of scope.
2. **Known prices only.** A price comes from the user's own trade, an entered value, a CSV file, a public OKX EU daily close, or an open Trading 212 position the user has just read. The last known price applies until the next one and is marked as old after seven days. An asset without a price is listed and stays outside the value. A stablecoin has no assumed peg.
3. **OKX prices only on request.** The download runs when the user presses the button. It sends coin symbols and dates without keys, amounts or account data. There is no scheduled job and no price service for securities.
4. **Two measures of return.** The time-weighted return (TWR) shows how the investments performed. The money-weighted return (MWR) also depends on when money came and went. Both include fees. A yearly equivalent appears only for a year or longer.
5. **Stated balances are evidence.** A balance from a bank, a broker or the user is stored next to the operations and compared with them. It never creates, changes or removes an operation. A difference is reported in the interval where it appears.
6. **Scenarios store inputs.** A forecast is calculated on every read from the chosen month and the current plans.
7. **Separate from tax.** `AssetPrice`, `BalanceCheckpoint` and `FinanceScenario` are never read by the tax engine. Valuations use the last NBP rate on or before a day, the tax conversion keeps using the last one before the event. Both share the cache of published rates.

## Consequences

- The server contacts one more public endpoint, on the OKX host that is already allowed. OKX sees the symbols and the address of the server. [Release constraints](../release-constraints.md) and the [threat model](../security/threat-model.md) state this.
- Values of securities are only as good as the entered or imported prices. A price per share must not be adjusted for later splits.
- Differences between recorded and stated quantities change the value as money added or taken out, not as a result. They are listed with their reason.
- The value history is calculated from the whole ledger on every request. Incremental aggregation stays open in [TASKS.md](../../TASKS.md).
- Results are estimates for information. They are not a tax basis and not investment advice.
