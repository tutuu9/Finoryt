# Reference calculations

Expected values for deterministic tests in `packages/tax-engine/poland`. NBP rates below are **real published values** (fetched from `api.nbp.pl` on 2026-11-29); all operations are synthetic.

Executable version: `packages/tax-engine/test/reference-calculations.test.ts` (and NBP date selection in `packages/integrations/test/nbp.test.ts`).

Assumption A1 ⚠: each foreign-currency amount is converted separately and rounded to 0.01 PLN (half-up) before summing.

## NBP rates used (EUR, table A)

| Table | effectiveDate | mid |
|---|---|---|
| 251/A/NBP/2025 | 2025-12-31 (Wed) | 4.2267 |
| 001/A/NBP/2026 | 2026-01-02 (Fri) | 4.2156 |
| 002/A/NBP/2026 | 2026-01-05 (Mon) | 4.2110 |

No table on 2026-01-01 (holiday) or 2026-01-06 (Trzech Króli, holiday) — confirmed by the API response.

## FX-1 Rate date selection

| Event date (Europe/Warsaw) | Expected table | Why |
|---|---|---|
| 2026-01-02 (Fri) | 251/A/NBP/2025, 4.2267 | previous day is a holiday → last business day is in the **previous tax year** |
| 2026-01-05 (Mon) | 001/A/NBP/2026, 4.2156 | weekend skipped |
| 2026-01-07 (Wed) | 002/A/NBP/2026, 4.2110 | 2026-01-06 is a holiday |
| 2026-01-02 00:30 Warsaw = 2026-01-01 23:30 UTC | 251/A/NBP/2025 | local date in Europe/Warsaw decides ⚠ |
| any date with no rate in API response | — | `MISSING_RATE` blocker, summary preliminary |

## T-1 Purchase without sale (R3, S1)

Buy 0.1 BTC for 1,000.00 EUR + 1.00 EUR fee, 2026-01-07.

- cost = 1,000.00 × 4.2110 = 4,211.00 + 1.00 × 4.2110 = 4.21 → **4,215.21 PLN**
- poz. 36 = 0.00 · 37 = 4,215.21 · 38 = 0.00 · 39 = 0.00 · 40 = **4,215.21** · 41 = 0 · 43 = 0.00 · 45 = **0**
- The return must still be filed (S2, S3).

## T-2 Sale for fiat, money left on the exchange (R1, S2)

Sell 0.05 BTC for 600.00 EUR, fee 0.60 EUR deducted (net 599.40 EUR credited), 2026-01-05. No withdrawal.

- revenue = 600.00 × 4.2156 = **2,529.36 PLN** (at trade time)
- disposal cost (fee) = 0.60 × 4.2156 = **2.53 PLN**
- Check (fee counted once): 2,529.36 − 2.53 = 2,526.83 = 599.40 × 4.2156 (2,526.83) ✓
- Variant T-2b: the export shows only the net 599.40 EUR and no fee column → revenue = 2,526.83, cost 0. **Never** gross-up *and* add the fee twice.

## T-3 PLN purchase, no conversion

Buy for 500.00 PLN + 2.00 PLN fee on 2026-01-02 → cost **502.00**. Buy for 100.00 EUR on 2026-01-02 → 100.00 × 4.2267 = **422.67**.

## Y-1 Annual result with excess costs (T-1 + T-2 + T-3)

| Poz. | Value |
|---|---|
| 36 revenue | 2,529.36 |
| 37 costs year | 4,215.21 + 2.53 + 502.00 + 422.67 = **5,142.41** |
| 38 costs prior | 0.00 |
| 39 income | 0.00 |
| 40 excess costs | 5,142.41 − 2,529.36 = **2,613.05** |
| 41 / 43 / 45 | 0 / 0.00 / 0 |

## Y-2 Profit with carry-forward

revenue 20,000.00 · costs year 8,000.00 · costs prior 1,500.00

- poz. 39 = 10,500.00 · 40 = 0.00 · 41 = 10,500 · 43 = 1,995.00 · 45 = **1,995**

## Y-3 Rounding (S3: < 50 gr down, ≥ 50 gr up)

| income (39) | base (41) | tax (43) | due (45) |
|---|---|---|---|
| 10,500.49 | 10,500 | 1,995.00 | 1,995 |
| 10,500.50 | 10,501 | 1,995.19 | 1,995 |
| 10,503.00 | 10,503 | 1,995.57 | 1,996 |

## C-1 Crypto → crypto (R1, S1)

0.01 BTC → 0.3 ETH, fee 0.0001 ETH. Expected: revenue 0, cost 0; event stored as `EXCHANGE` with classification `NON_TAXABLE_VC_TO_VC`; fee → `REVIEW` (not deductible per S1 when it is a cost of the swap). Requires both assets `VIRTUAL_CURRENCY` in the qualification table; if either is `UNKNOWN` → review, summary preliminary.

## C-2 Payment with crypto (R1)

Pay a 300.00 PLN invoice with BTC. Expected revenue **300.00 PLN** ⚠ (valuation = value of the service received). A bank/card row alone is insufficient — the debited asset must be evidenced.

## C-3 Own transfer and bank evidence

1,000.00 EUR from Revolut → Bybit EU (fiat deposit), then 0.1 BTC Bybit → OKX (network fee 0.0001 BTC). Expected: no revenue, no cost from the deposit or the transfer; Revolut row linked as evidence to the deposit; network fee → review. Only the later buy creates a cost.

## CF-1 Manual carry-forward without double counting

2025 Finoryt snapshot has poz. 40 = 1,200.00; user enters 1,180.00 from the **filed** 2025 return. Expected: discrepancy warning (20.00 PLN), engine uses **exactly one** selected value (default: the filed return) → 2026 poz. 38 = 1,180.00; never 2,380.00.

## CF-2 Recalculation of a prior year

2025 recalculated after a correction → 2026 snapshot that used the old 2025 poz. 40 is marked `STALE_INPUT`; the UI asks to recalculate 2026 and notes a possible *korekta* of 2025.

## RS-1 Rule version

Same inputs with `PL-2025-v1` and `PL-2026-v1` produce identical amounts; snapshot for 2026 is labeled *provisional* and field numbers are hidden until the form is verified.
