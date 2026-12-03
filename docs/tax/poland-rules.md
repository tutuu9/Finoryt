# Polish tax rules for virtual currencies (individuals, non-business)

Checked 2026-11-29. Everything here is a **preliminary interpretation** for implementation; items marked ⚠ require review by a *doradca podatkowy* (see [advisor-questions.md](advisor-questions.md)).

## Sources

| ID | Source | Notes |
|---|---|---|
| S1 | MF — *Zbycie kryptowalut*: <https://www.podatki.gov.pl/podatki-osobiste/pit/informacje-podstawowe/co-jest-opodatkowane/zbycie-kryptowalut/> | published 2025-12-15, updated 2026-11-23 |
| S2 | MF — *PIT-38 za 2025 rok* (Twój e-PIT): <https://www.podatki.gov.pl/twoj-e-pit-rozlicz-roczny-pit-online/pit-38-za-2025-rok> | updated 2026-01-30 |
| S3 | MF — *Broszura informacyjna do PIT-38 za 2025*: <https://www.podatki.gov.pl/media/g5ebnm2e/broszura-do-pit-38-za-2025-r.pdf> | PDF dated 2025-12-05/08, 12 pages; text extracted and read |
| S4 | MF — *Formularze PIT*: <https://www.podatki.gov.pl/podatki-osobiste/pit/formularze-pit> | lists "Aktualny formularz PIT-38 (18)" |
| S5 | ISAP — ustawa z 26 lipca 1991 r. o PIT (consolidated text referenced by S1: WDU20260000592) | <https://isap.sejm.gov.pl/> — article texts to be re-read before release |
| S6 | NBP Web API: <https://api.nbp.pl/en.html> | |

## R1. Taxable event — *odpłatne zbycie waluty wirtualnej* (art. 17 ust. 1f)

Exchange of a virtual currency for:

- legal tender (*prawny środek płatniczy*) — sale on an exchange, OTC, kantor, P2P;
- goods, services, or property rights other than a virtual currency;
- settling other obligations with a virtual currency.

Revenue arises **at the moment of disposal** (S2) — a sale for EUR that stays on the exchange is taxable at trade time.

**Not a disposal:** exchange between virtual currencies, on an exchange or one-off (S1). Transfers between own wallets/accounts, deposits and withdrawals are not disposals.

## R2. Definition of virtual currency

Art. 2 ust. 2 pkt 26 of the AML act (ustawa z 1 marca 2018 r.), referenced by art. 5a pkt 33a ustawy o PIT and by the brochure (S3 część E): a digital representation of value that is not legal tender, an international settlement unit, e-money, a financial instrument, a bill of exchange or cheque, and is exchangeable for legal tender and accepted as a medium of exchange, and can be stored/transferred/traded electronically.

⚠ **Stablecoins and MiCA tokens:** whether a given token (e.g. an e-money token like EURC/USDC under MiCA) is a *waluta wirtualna* or e-money is a legal question per token. Finoryt therefore keeps an **asset qualification table** (asset → `VIRTUAL_CURRENCY` | `NOT_VIRTUAL_CURRENCY` | `UNKNOWN`, with source and date). Unknown ⇒ operation goes to review; it is never decided from the ticker or a fiat peg. A change of the AML definition in 2026–2027 must be re-verified on ISAP before enabling a new tax year.

**USDC (decided 2026-12-03, #7, pending advisor confirmation).** USDC is treated as a virtual currency (`basis: assumed` in `packages/ledger/src/assets.ts`), following the common Polish practice for stablecoins: buying USDC for PLN is an acquisition cost, selling it for PLN is revenue, swapping it for another virtual currency is not taxable. Open point: under MiCA USDC is an e-money token, and the AML definition excludes e-money. If an advisor or a KIS interpretation says otherwise, remove the entry; operations then return to review on the next sync. Other stablecoins (USDT, EURC, …) stay `UNKNOWN`.

## R3. Deductible costs (art. 22 ust. 14–16)

Deductible (*koszty uzyskania przychodów*): **documented expenses directly incurred on acquiring** virtual currency, and **costs related to disposal**, including documented payments to intermediaries (exchanges, VASPs — art. 2 ust. 1 pkt 12 AML act) (S1, S3).

Not deductible (S1): financing costs (loans, credit), costs of crypto↔crypto exchange, mining hardware and electricity.

**Annual cost pool, not FIFO** (art. 22 ust. 15–16; S1): all costs incurred in the tax year are reported in that year **even without any sale**; the excess of costs over revenue is carried to the next year's return (poz. 38). There is no lot matching and no FIFO.

### Fees ⚠

| Fee | Default treatment |
|---|---|
| Trading fee in fiat on a fiat→crypto buy | acquisition cost |
| Trading fee in fiat on a crypto→fiat sale | disposal cost |
| Fee already netted in the proceeds (net amount received) | revenue = **gross** amount, fee = cost; or revenue = net and no separate cost — the engine uses gross+cost and **asserts the fee is counted once** |
| Fee paid in crypto (e.g. BNB/BTC deducted) | **review** — no confirmed rule; value and qualification unclear |
| Fee on a crypto↔crypto exchange | not deductible (S1) |
| Network/withdrawal fee on own transfer | **review** — not directly acquisition/disposal |
| Fiat deposit/withdrawal fee (bank/exchange) | **review** — link to a specific acquisition/disposal needed |

## R4. Annual calculation (art. 30b ust. 1a, 5a–5d)

The field numbers below are for tax year 2025. The source field for prior costs depends on the previous year's form version. [Carry-forward by tax year](pit-38-fields.md#carry-forward-by-tax-year)

```text
revenue_year         = Σ disposal revenue in PLN                       (poz. 36)
costs_year           = Σ deductible costs incurred in the year in PLN  (poz. 37)
costs_prior          = previous year's excess costs (carry-forward)    (poz. 38)
income               = max(0, revenue − (costs_year + costs_prior))    (poz. 39)
excess_costs         = max(0, (costs_year + costs_prior) − revenue)    (poz. 40)
tax_base             = round_to_full_zloty(income)                     (poz. 41)
rate                 = 19%                                             (poz. 42)
tax                  = tax_base × rate                                 (poz. 43)
foreign_tax_credit   = 0 by default (art. 30b ust. 5e–5f; review)      (poz. 44)
tax_due              = round_to_full_zloty(tax − foreign_tax_credit)   (poz. 45)
```

- Crypto income is **not combined** with other capital income (część C/D) — separate base (art. 30b ust. 5d).
- No "loss" exists for crypto (S1); only excess costs carried forward.
- Rounding (S3): base and tax due rounded to full złoty — < 50 gr down, ≥ 50 gr up. Other amounts in PLN with grosze.

## R5. FX conversion (art. 11a)

Foreign-currency revenues and costs → PLN at the **NBP mid rate of the last business day before** the day of revenue / cost (S3 p.1). See [../integrations/nbp.md](../integrations/nbp.md).

⚠ **Crypto-quoted transactions:** when a disposal is against goods/services (not fiat), revenue = market value of what was received (art. 19). Source of valuation must be stored.

## R6. Products requiring manual review (default)

Staking, Earn/savings, airdrops, bonuses, coupons, cashback, referral rewards, lending, launchpools, liquidity mining, derivatives/futures, NFT, unknown product types. These may constitute other income sources or be zero-cost acquisitions; automation only after confirmed legal qualification + tests.

**Derivatives (decided 2026-12-03, pending advisor confirmation).** Futures/perpetual contract results (realised P&L, trading fees, funding fees) are classified automatically as `DERIVATIVE`: excluded from poz. 36–45, no tax lines. Reason: a contract is not a virtual currency, and its settlement is income from derivative instruments (art. 17 ust. 1 pkt 10), not *odpłatne zbycie waluty wirtualnej* (art. 17 ust. 1 pkt 11). Some contracts are not even on virtual currencies (e.g. perpetuals on pre-IPO shares). The user declares such income in the other part of PIT-38 themselves; Finoryt does not calculate it. The user can reclassify any such event. If an advisor decides otherwise, change the `derivative` rule in `packages/ledger/src/classify.ts`.

## R7. Filing

- Return: PIT-38, **15 February – 30 April** of the following year (S1, S3). A return filed earlier is deemed filed on 15 February.
- Payment of tax due: **by the filing deadline** (S3: "przed upływem terminu określonego na złożenie zeznania").
- Must be filed also when only costs were incurred (S2, S3).
- Exchanges do not issue PIT-8C for crypto (S1).
- Deadline shifting when 30 April falls on a weekend/holiday (art. 12 § 5 Ordynacji podatkowej) — **not computed automatically**; each year's deadline is entered from the official source. For tax year 2026: 30 April 2027 is a Friday.

## R8. Reporting changes (context)

DAC8 implementation (reported in secondary sources as Dz.U. 2026 poz. 347) requires crypto-asset service providers to report user transactions from 2026-01-01. This does not change the computation but increases the importance of reconciling with what exchanges report. ⚠ Verify on ISAP.
