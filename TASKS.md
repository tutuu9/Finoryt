# Delivery stages

## Stage 1 – baseline and compatibility

- [x] Inventory existing modules, adapters, tax rules, tests and deployment. See [audit](ARCHITECTURE.md).
- [x] Add an incremental migration, populated-schema upgrade test and tax input stability check. Preserve existing rule versions.
- [x] Check old and new NBP cache representations and keep file imports outside API coverage.

## Stage 2 – ingest and verify

- [x] Preview and atomically import bounded CSV and XLSX statements with normalized legs, hashes, row provenance and account-scoped deduplication.
- [x] Support bank and broker templates and three exchange spot-fill schemas. Add synthetic [examples](tests/fixtures/synthetic/).
- [x] Add Trading 212 positions, instrument types and paged stock/ETF executions with fixed GET paths.
- [x] Read selected native layouts for all eight sources without conversion. Test CSV/XLSX parity, preambles, Polish aliases, Excel serial dates, multi-sheet selection and previous booking keys. See [formats and evidence](docs/finance.md).
- [ ] Verify additional structural variants independently, especially ZEN personal and Bybit EU. Add DST-aware zones and further localizations. Validate corporate action headers against additional provider samples.
- [x] Match unique same-asset transfers across accounts and months. Show ambiguous pairs in Activity and persist audited confirmation or rejection independently from the ledger.
- [x] Review cross-ID candidates, retain the chosen record in projections and future crypto inputs, and support undo with immutable originals and stale snapshot notices.
- [x] Reconcile one-to-two and one-to-three transfers in both directions. Pair explicit FX movements and read settled conversion rows with fees.
- [x] Handle broker splits, consolidations, ticker changes, stock dividends, share-only mergers and spin-offs with explicit quantities. Suppress unsupported return estimates.
- [ ] Extend matching to many-to-many settlement, independent payment evidence, alternate instrument identifiers and mixed cash/share consideration.
- [ ] Verify new reads with separately authorized sandbox accounts. No live credentials are needed for tests.

## Stage 3 – personal finances

- [x] Add monthly activity, wallet changes, fees, income and expenses, category totals, CSV, goals, reserves, subscriptions, return estimates and scenario projections.
- [x] Add local category suggestions, explicit confirmation, unusual expense flags and read-only PL/EN question matching.
- [x] Save named cash flow scenarios and calculate them again for every month from current wallets and subscriptions.
- [x] Compare stated balances with recorded operations, read verified running balances from statements and list operations that explain a difference.
- [x] Store closing prices (entered, CSV, public OKX EU data on request, Trading 212 positions) and show the value history of the investments.
- [x] Calculate time-weighted and money-weighted returns and list every assumption behind them. See [ADR-0014](docs/adr/0014-portfolio-value.md).
- [ ] Replace the full recalculation of reports and portfolio values with incremental aggregation. A synthetic history of 3,000 events, five years and 20 assets takes about 1.4 seconds of calculation per portfolio request.
- [ ] Evaluate classifier accuracy on independently labelled synthetic cases.
- [ ] Check running balances and price matching on more statement variants, including Revolut files with several products and lower-case Trading 212 tickers.

## Stage 4 – security and tax

- [x] Reuse encrypted credentials, audit finance writes and CSV export, prevent redirect forwarding, implement password-confirmed erasure and encrypted database backups.
- [ ] Schedule off-host backup replication per deployment, monitor restores and implement independent retention for copied archives.
- [ ] Review the official 2026 form and brochure before publishing a new verified rule set. Keep securities, dividends and PIT-8C outside the crypto calculation until separately sourced, versioned and tested.
- [ ] Reconcile old source limitations, including historical MEXC and OKX gaps and Bybit conversions, before accepting reports as complete.
