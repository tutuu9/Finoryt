# Personal finance guide

## Try a synthetic statement

1. On a disposable instance open Accounts & imports and add an MBANK account.
2. Open Import CSV / XLSX, choose [wallet.csv](../tests/fixtures/synthetic/wallet.csv), preview the first five new operations and confirm. Check the counts.
3. Preview [wallet.xlsx](../tests/fixtures/synthetic/wallet.xlsx) for the same account. Expect nine duplicates and zero new operations.
4. Open Personal finances and select March 2026. Net movements are PLN 3,568 and EUR 90. PLN spending is 2,011 with 1.01 in separate fees. The exchange moves 420 PLN into 100 EUR. Open Activity for categories, unusual amounts and source records.
5. Add a monthly subscription for 7.99 EUR. Project two months with 10 EUR income, 5 EUR other expenses and a one-time adjustment of −1 EUR. The scenario gives 86.01 EUR and 83.02 EUR, assuming the imported net change is the entire opening balance.
6. Import [broker.csv](../tests/fixtures/synthetic/broker.csv) on a separate XTB account. Two executions of one order remain distinct. After the sale, estimated realized gain is 23 EUR with 101 EUR remaining cost.
7. Import [reconcile-bank.csv](../tests/fixtures/synthetic/reconcile-bank.csv) on the mBank account. Under Reconcile add a balance of 4000 PLN on 2026-03-31. It implies 432 PLN before the first import. Add 3836.40 PLN on 2026-04-30. April shows a difference of +47.60 PLN and lists the two payments of that amount. Confirm them as one duplicate and the balance matches.
8. Under Plans calculate the forecast of step 5 again and save it as a scenario. Choose another month and compare.
9. Remove the XTB account, import [reconcile-broker.csv](../tests/fixtures/synthetic/reconcile-broker.csv) on a Trading 212 account and open Portfolio for April 2026. Two shares are left, worth 160 PLN at the price of the last sale. 242 PLN went in and 159 PLN came out, so the result is 77 PLN, with a TWR of 31.82% and an MWR of 60.20%. Enter a price of 100 PLN for 2026-04-30 and the value becomes 200 PLN.

## Accepted files

Choose the account first, then upload an unchanged CSV or XLSX matching one of the profiles below. Compare amounts, signs, timezone, skipped rows, duplicates and the first five new events before confirming. The account selects the adapter. Headers alone cannot authenticate a provider. All eight profiles have paired [synthetic examples](../tests/fixtures/synthetic/exports/) and event/key parity tests. The XLSX cases test the same data in another container and do not imply that every provider offers both downloads. No personal files were used to validate these adapters.

| Source | Supported table | Evidence and limits |
|---|---|---|
| Revolut | Account statement with `Type,Completed Date,Description,Amount,Fee,Currency,State`, selected Polish aliases. One signed movement per row, positive separate fee. | Synthetic layout. Exchange rows remain separate wallet movements. No automatic FX pairing or direct personal API. |
| ZEN | Signed `Amount` or separate Debit/Credit, transaction date, currency, optional transaction ID, type, status, title and fee. Selected Polish aliases. | **Provisional header mapping**. [ZEN](https://ask.zen.com/hc/pl/articles/11658547942812-Jak-pobra%C4%87-wyci%C4%85g-z-konta) confirms single-currency CSV availability. Personal column names still need independent confirmation. No personal API. |
| mBank | Polish operations history, e.g. `#Data operacji;#Opis operacji;#Kwota`, optional title, counterparty and trailing empty column. Currency in a column, amount suffix, preamble or input field. | [Example layout](https://mksiegowa.pl/www/pl/doc/legacy/ImportMbank). No direct API. |
| XTB | Cash operations table in xStation history, e.g. `ID,Type,Time,Comment,Symbol,Amount`. Cash deposits, withdrawals, selected income/charges and physical stock purchases/sales with quantity or a recognizable execution comment. | [XTB history](https://www.xtb.com/pl/centrum-pomocy/platformy-tradingowe/historia-pozycji-oraz-operacji-gotowkowych-web-i-aplikacja-mobilna), [comment pattern](https://github.com/Introligator1998/xtb). Position summaries are ignored to prevent double counting. No [direct API](https://www.xtb.com/int/help-center/our-platforms-6-4/does-xtb-offer-investment-automation-tools). |
| Trading 212 | History with Action, Time, Total and Currency (Total). Executions need ID, Ticker or ISIN and No. of shares. Selected deposits, withdrawals, dividends, interest and charges. | [History columns](https://community.trading212.com/t/what-information-activicy-report-contains/81675). Conversions and non-cash adjustments need the explicit fields below. Separate read-only API below. |
| Bybit EU | Spot Trade History with Spot Pairs, Direction, Filled Value/Price/Quantity, Fees, Transaction ID and UTC timestamp. | [Bybit example headers](https://grid.cryptact.com/exchanges/bybit) describe global exports. **EU website variant unverified**. Tax API TRADE/1 is a separate profile. |
| OKX EU | Single-row spot fills with Time, Symbol, Action, Amount in base units, Filled Price and signed Fee with Fee Unit. A supplied balance unit must be the base asset. | [Trading history](https://www.okx.com/en-gb/help/how-to-check-download-order-history-position-history-and-trading-history). Gross is quantity × price. Multi-row bills and non-spot products are unsupported. |
| MEXC | Spot trade history with Pairs, Time, Side, Filled Price, Executed Amount, Total, Fee. Deposit and withdrawal rows with TxID and explicit settlement. | [Example importer schema](https://www.jsdelivr.com/package/npm/%40gfargo/daybook). A withdrawal request amount must equal settlement plus the same-asset fee. |

For both native brokers the signed cash impact uses the settled amount once. Embedded fees remain in the original fields. A generic `SECURITY:` prefix preserves holdings when stock versus ETF is unspecified. A template or API may use a different instrument key. Avoid mixing overlapping histories. The exchange adapters also handle explicit completed network movements with direction or a deposit/withdrawal column, timestamp, asset, transaction hash, positive settled principal and explicit same-asset withdrawal fee. These common aliases are tested synthetically. They do not cover every [OKX download](https://www.okx.com/help/how-do-i-download-my-statements) or Bybit report.

- CSV supports comma, semicolon or tab and UTF-8, plus Windows-1250 for mBank. The header must be among the first 100 records. XLSX accepts up to 16 standard sheet parts and requires exactly one matching table. Shared strings, inline strings and 1900/1904 serial dates are supported. Formulas and errors in the selected table, encrypted files, macros, XLS and PDF are unsupported.
- Maximum 750,000 bytes, 2,000 data records, 96 columns and 1,024 characters per cell. Numeric cells use stored digits. Excel may have already truncated long identifiers. The source stores parsed fields, worksheet part and physical row (ending line for multiline CSV), plus the file hash on the run.
- A currency input supplies missing information only. For timestamps without a zone the default offset is +00:00. Select the export offset before preview. A fixed offset cannot represent a daylight-saving transition. Explicit UTC columns take priority. Booking dates without times retain the Warsaw calendar day.
- Recognized pending, cancelled, reversed and failed bank rows are reported separately and skipped. Unrecognized or incomplete rows reject the file. Inspect reversals against the original statement. No skipped row is a confirmed balance movement.

### Existing templates

- Bank template fields are `id,date,description,kind,amount,currency,fee,received,receivedCurrency`. Use ISO YYYY-MM-DD or an ISO timestamp with offset, signed gross amount, uppercase currency and nonnegative fee. An absent fee defaults to zero. Optional feeCurrency defaults to transaction currency. Use a decimal point or decimal comma in bank and broker files. Never mix net debits with separate fees.
- Use INCOME, EXPENSE, TRANSFER or FX. A missing bank kind is inferred from sign unless the Type column indicates a transfer, exchange or top-up. Check salary transfers, refunds and internal transfers before confirmation. Enter both FX legs in one FX row with negative amount, positive received and a different receivedCurrency, or import two signed TRANSFER movements. Do not mix both representations.
- Broker fields are `date,orderId,fillId,kind,amount,currency,fee,instrument,symbol,quantity`. BUY spends cash, SELL receives it. Give the gross signed cash leg, positive quantity and STOCK or ETF. One fillId per execution is required (id or ID is also accepted). Keep orderId for reference. Use the same execution identifiers across sources. The broker template can also carry explicitly typed cash movements.
- Exchange templates are flat extracts of spot data in the field names used by the mappers. Use decimal points. One row per execution, including a zero for no fee. Keep the signs and gross/fee conventions of the source. Never convert order totals into guessed fills. A file cannot certify a time interval of API coverage.
- IDs are scoped to one account and dataset. Without bank IDs, a digest of normalized content and its occurrence number keeps identical rows within one file. Two indistinguishable payments in separate files can collapse. Different IDs for one payment can duplicate it. A changed event under a known ID aborts the upload. Check preview counts before confirming. Re-upload after a conflict requires a new preview.

## Transfer reconciliation

Import [Revolut](../tests/fixtures/synthetic/exports/revolut.csv) and [ZEN](../tests/fixtures/synthetic/exports/zen.csv) on two accounts. In March 2026 Activity the PLN 250 movements should link automatically, with a separate PLN 0.10 fee. Confirm a link to keep it when another candidate appears, or reject it to restore standalone treatment. The mBank and XTB examples also pair across March and April. April receipts stay out of March wallet balances.

- An automatic pair requires two transfer-like records on different owned accounts, opposite directions, a single principal of the exact same asset and Decimal amount, at most three Warsaw calendar days apart and exactly one candidate on **both** sides. Non-fiat automatic links also require equal network hashes. Conflicting hashes exclude the pair. Fees are never subtracted a second time.
- Ties, missing crypto references and a transfer opposite a plain expense or income require review. Ordinary expense/income pairs, trades, exchanges and rewards are excluded. Search inspects up to 64 candidates per day, direction, asset and amount. A truncated result cannot auto-match. More complex cases use the separate group review below.
- Automatic matches are estimates and can change on subsequent imports. A coincidental unique pair is possible. Confirmations and rejections persist with audit history. Reconfirming a rejected pair is possible while both sides are available. Reject an existing confirmation before assigning a different counterpart.
- Unpaired native bank wires count as income or spending. Explicit template TRANSFER, broker deposits/withdrawals and exchange transfers remain wallet-only movements. Linked principal is excluded from income, spending, categories and expense alerts. Original wallet movements, fees, source records and tax classification stay unchanged. Monthly CSV adds original kind, reconciliation status and matched counterpart ID.

## Group reconciliation

Open **Personal finances → Reconcile** for the selected month. The list includes groups with at least one member in that month. Open Activity for the raw evidence. A confirmation or rejection is stored with its owner and an audit entry. Undo a confirmation to reject the match, then confirm again if needed. No operation is deleted or sent to a provider.

- **Different IDs.** Candidates share an account, event kind, UTC second and matching asset, direction, quantity and fee legs. A bare security type may match a typed security with the same symbol. Descriptions can differ. This is a review signal only. Check both source records and the execution IDs. Two same-size partial fills can be legitimate. Choose the entry to keep, or reject the duplicate suggestion. An excluded copy remains in Activity, with its own provenance. The CSV puts its legs in `excluded_duplicate`. Never sum these into the totals.
- **Crypto.** Confirming or undoing an exchange duplicate marks the affected year's saved calculation stale. Recalculate to apply the choice. Previously saved inputs, hashes and classifications remain unchanged. A duplicate decision does not certify coverage. Neither grouped transfers nor FX links change PIT-38 classifications.
- **Split transfers.** One transfer can settle as two or three smaller entries on other accounts, in either direction. The asset must match and principal amounts must add up exactly using Decimal. Each fragment must be within three Warsaw calendar days of the single entry. Fees stay on their original rows. Conflicting network identifiers exclude a group. Non-fiat automatic links require matching references. Competing direct matches and alternate decompositions require review. Confirmed groups reserve their members. Separate ordinary income and expenses are never automatically combined.
- **FX.** Two explicitly marked EXCHANGE rows in different fiat currencies can form a pair within three days. Unique pairs with an identical stored instant on the same account can auto-match. Cross-account and other plausible pairs need review. The shown gross rate is incoming divided by outgoing using the recorded transaction amounts. It is separate from historical NBP tax rates. No fiat amount is reconstructed from a quote. Both movements and fees retain their original dates.
- **Limits.** Group discovery skips crowded pools above 16 potential parts or 12 valid decompositions per anchor, day buckets above 64 and duplicate sets above 16. Review the original records if a limit warning appears. Different settlement times, symbols, net versus gross presentations or differently itemized fees can leave unresolved overlaps.

Try [bank movements](../tests/fixtures/synthetic/reconcile-bank.csv) and [broker movements](../tests/fixtures/synthetic/reconcile-broker.csv) on separate mBank and Trading 212 accounts in April 2026. A PLN 500 payment matches PLN 200 and 300 credits. USD 100 pairs with PLN 385. Two PLN 47.50 expense rows remain counted until you choose one.

### Conversion columns

The template uses `kind=FX`, a negative amount, currency, positive received amount and receivedCurrency. The [Trading 212 example](../tests/fixtures/synthetic/exports/trading212-actions.csv) uses Currency conversion from amount and Currency conversion to amount, with matching Currency (...) columns. Following this [observed CSV convention](https://cgt-calc.uk/brokers/trading212/), Total represents the conversion charge in Currency (Total). An explicit conversion fee and Total must agree. Check this convention against the preview before confirming. Other explicit profiles accept From amount, From currency, To amount, To currency and optional Fee and Fee Currency. Two-row [XTB conversions](../tests/fixtures/synthetic/exports/xtb-actions.csv) and separate bank exchange movements use their signed amounts. A conversion represented both as a complete row and as separate movements must be resolved outside this matcher.

## Stated balances

Open **Personal finances → Reconcile → Add a balance** and enter what your bank, broker or exchange showed at the end of a day, after all operations made on that day. An overdraft or a card debt is negative. The page compares the balance with the previous one plus every operation recorded since then.

- The first balance of a wallet has nothing to compare with. It fixes the opening balance, which is what the wallet held before the first recorded operation.
- Each later balance starts from the previous stated one. A missing payment is therefore reported once, in the interval where it happened. Up to five operations with exactly the missing amount are listed. They can be repeated entries or payments booked on another day. Nothing is corrected.
- Bank and broker files can state balances themselves in a column `Balance`, `Saldo`, `Saldo po operacji`, `Saldo po transakcji`, `Balance after` or `Account balance`. The preview says whether the column follows from row to row. The first and the last proven day are saved only when every row fits. A break names the row where operations may be missing, and the import continues without saving a balance. Exchange files are not checked.
- Balances follow the day an operation was made, not the day it was booked. A payment made on 30 January and booked on 2 February belongs to January here. A stored statement balance can differ from the printed month-end balance for that reason, and it is recalculated when the next file brings such a payment. If recorded operations are missing from a file near its first or last day, the days they affect are left out.
- A file never replaces a balance you entered.
- A file which mixes several running balances in one currency, such as Revolut Current and Savings, is not checked.

A wallet with a stated balance shows its balance in the monthly report, and forecasts start from it. Balances never create or change an operation and never enter the PIT-38 calculation.

## Broker actions

Both brokers accept the [existing template extended with newSymbol and newQuantity](../tests/fixtures/synthetic/reconcile-broker.csv). An ID, date, kind, instrument and original symbol are required. Cash and fee must be empty or zero. Native-style action profiles use Time, ID, Action or Type, Ticker or Symbol, Old quantity, New quantity and New ticker or New symbol. The aliases are synthetic contracts. A ratio without actual quantities is insufficient. Brokerage APIs still fetch only the documented read-only data below.

| Kind | Required quantities and symbols | Household estimate |
|---|---|---|
| SPLIT, REVERSE_SPLIT | quantity before, newQuantity after, same symbol | Retain total moving-average cost only when the old quantity matches the whole known position. |
| RENAME | Equal old and new quantities, newSymbol | Move the known position and cost if the destination has no existing position. |
| STOCK_DIVIDEND | newQuantity is the incremental allocation, same symbol | For an existing position, spread unchanged aggregate cost over the larger position as a planning assumption. |
| MERGER | Old quantity surrendered, different newSymbol and quantity received | Update holdings and suppress unsupported basis estimates. |
| SPINOFF | Parent symbol, newSymbol and incremental newQuantity | Retain parent units and suppress estimates for both instruments until an allocation is available. |

These models use explicit share movements. See Trading 212 on [splits](https://helpcentre.trading212.com/hc/en-us/articles/360007139378-What-is-stock-split-and-reverse-stock-split-Invest-ISA) and [share distributions](https://helpcentre.trading212.com/hc/en-us/articles/360020001898-Will-I-get-shares-from-mergers-spin-offs-acquisitions-or-stock-dividends). Cash in lieu, mixed consideration, fractional rounding rules and tax allocation are unsupported. No securities or dividend tax calculation is added.

## Read-only access

Use a separate key per connector with only the required read scopes and IP restrictions where available. API keys go through the HTTPS account form. The local verifier rejects an OKX key with extra permissions. Bybit, MEXC and Trading 212 are marked unverifiable in this implementation. Revoke at the provider as well as removing the local credential.

Trading 212 uses [positions](https://docs.trading212.com/api/positions/getpositions), [metadata](https://docs.trading212.com/api/instruments/instruments.md) and [order history](https://docs.trading212.com/api/historical-events/orders_1.md) on the live API host. Grant only the matching read scopes. No orders are created. The page size is 50. Use the next-page action until the cursor ends. Metadata is cached in memory for ten minutes. Rate limits or authentication errors require retrying later. Reading positions never changes quantities. It only saves today's unit prices for the [portfolio value](#prices). History imports only TRADE fills with recognized STOCK or ETF metadata. Non-trades, missing data and unsupported types can leave gaps. Check skipped counts. Net wallet impact is used once, with the original charge breakdown retained in the source payload. A separately itemized fee file can therefore conflict. No dividend, balance, corporate-action or securities tax reconciliation is implied.

## Reading the report

- Income, expenses and separately itemized fees are grouped by original asset. A wallet total is counted from a [stated balance](#stated-balances) if there is one. Otherwise it is the cumulative net movement through month end, which leaves out earlier funds. The CSV separates totals from individual legs. Do not sum those sections together.
- Return estimates use moving average cost per account and instrument, including compatible cash fees. Percentage means cumulative realized result divided by the basis of units sold, multiplied by 100. Mixed settlement currencies, unknown basis, non-cash fees and transfers can suppress estimates. Missing history which cannot be detected can still bias a result. These estimates use no market prices. See [portfolio value](#portfolio-value-and-returns) for those.
- Confirmed labels drive category totals. Local suggestions use token similarity to examples and confirmed descriptions. The anomaly flag compares against three times the median of 5–50 prior expenses in that wallet. This is a review signal only. The chat supports PL/EN terms for expenses, income, fees, balances, subscriptions, unusual spending and text lookup. It has no write tools, external LLM, conversation memory across reloads or general financial advice capability.
- Forecasts start from all wallets in one currency, apply a user-entered flat monthly income and expense, subtract current subscriptions in that currency and apply the one-time adjustment in month one. They run for 1–60 months after the selected month. Savings progress and reserve targets are manual. Neither goals nor scenarios transfer money.
- The PIT-38 module remains limited to virtual currency. Consult the [2025 MF brochure](https://www.podatki.gov.pl/media/g5ebnm2e/broszura-do-pit-38-za-2025-r.pdf), [NBP source](https://api.nbp.pl/en.html), [assumptions](tax/poland-rules.md) and [asset qualification](../packages/ledger/src/assets.ts). The provisional 2026 rule set cannot supply verified field numbers. No new tax rules were published in this change.

## Saved scenarios

Under **Personal finances → Plans** calculate a forecast and save it under a name. Up to 20 scenarios are kept. A scenario stores its inputs only: currency, monthly income, monthly expenses without subscriptions, a one-time amount for the first month and 1–60 months. The result is calculated again for the chosen month, from its wallets and the current subscriptions. The same scenario can therefore show another result after an import or in another month. The page names the first month that ends below zero.

## Portfolio value and returns

Open **Personal finances → Portfolio**. It covers the crypto, shares and funds of all accounts at the end of the chosen month, or today for the current month, in PLN, EUR or USD. Cash is not included. The figures are estimates for information, not a tax basis and not investment advice.

### What counts as money in and out

- Buying adds money to the portfolio and selling takes it out, both including fees. Salaries and deposits never look like a profit.
- Dividends and share lending income from XTB and Trading 212 leave the portfolio as cash and count as a result. Broker charges and taxes lower the result. Interest on free cash and cashback are left out.
- Rewards, results of derivatives, asset fees and corporate actions bring no new money. They change the result only.
- Transfers between your accounts do not count once they are matched. A transfer without the other side, a crypto payment and an operation of an unknown type count as money added or taken out at the market price of the day. Match transfers under Activity or Reconcile.
- A [stated balance](#stated-balances) of an asset corrects its quantity: what you held before the first import, and later differences. More units sold or sent than recorded are added as well. The page lists these adjustments with their reason. They count as money added or taken out, not as a result.

### Prices

The last known price applies until the next one. A price older than seven days is marked. An asset without any price stays outside the value and is listed. When its first price arrives, the units that came from outside count as money added at that price. Foreign currencies use the last NBP mid rate on or before the day. That differs from the tax conversion, which needs a rate from before the event. No stablecoin is assumed to be worth one dollar or one euro.

| Source | When it applies |
|---|---|
| Own trade | The price of your largest execution of the day, before fees. A saved price of the same day comes first. |
| Entered | Under **Price sources → Enter a price**. Files, downloads and broker values never replace it. |
| CSV file | `date,asset,price,currency` as below, or a quote history of one asset with a date column (`date`, `data`) and a closing price column (`price`, `close`, `cena`, `zamkniecie`, `kurs zamkniecia`). Choose the asset and the currency of a quote history in the form. A file replaces downloaded prices of the same days. |
| OKX EU | **Update crypto prices** downloads completed daily closes (UTC) of the coins in your history against EUR, then USDC, then USDT. OKX receives coin symbols and dates, without keys, amounts or account data. Nothing is downloaded unless you press the button. |
| Trading 212 | **Read open positions** saves today's value of one unit for securities that your history already holds under the same ticker. |

```csv
date,asset,price,currency
2026-03-31,STOCK:XYZ,95.40,PLN
2026-03-31,ETF:SYNTH,21.15,EUR
```

- A price file holds up to 20,000 rows and 750,000 bytes. Dates are YYYY-MM-DD, YYYYMMDD or DD.MM.YYYY. Columns are separated by a comma, semicolon or tab. Comma-separated files need decimal points. Rows without a price are skipped and counted. Any other unclear row rejects the file and names its number.
- Use closing prices that are **not adjusted** for later splits or dividends. Quantities in the ledger are the ones of that day, so an adjusted history gives wrong values before a split. The page warns when a saved price is more than 1.5 times above or below your own trade on that day.
- OKX EU has pairs against EUR only since late 2023. Older prices in USDC or USDT need a price of that stablecoin for the same days, for example from your own purchase. The page lists coins that OKX does not trade and coins that were not downloaded in time. Run the update again for the latter.

### Returns

- The result is the final value minus the value at the start minus the net money added.
- **TWR**, the time-weighted return, multiplies the growth between all days with an operation or a valuation. The size and the date of a deposit do not affect it. Use it to judge the investments.
- **MWR**, the money-weighted return, is the constant rate that turns all your payments into the final value. It depends on when you added and took out money. A dash means that no single rate fits, which can happen after large withdrawals.
- Money added counts from the start of its day, money taken out until the end of its day. Values below 0.1% of the highest value so far do not measure growth, because a fee paid from a remainder would look like a total loss.
- Four periods are shown: the chosen month, the time since 1 January, 12 months and the time since the start. A yearly equivalent appears for a year or longer only.
- The page names the periods that rely on old prices or on adjusted quantities. The chart shows weekly points for about half a year and month ends for longer spans. A table with the same numbers is below it.
