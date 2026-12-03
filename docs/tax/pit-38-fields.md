# PIT-38 field mapping

## Tax year 2025 — PIT-38(18) — **verified**

Field numbers and Polish labels were checked on 2026-12-01 against parts E and F on page 2. [Official PIT-38(18)](https://www.gov.pl/attachment/1874d956-4063-4a9c-a65c-ab7b6bc7aa30#page=2)

| Poz. | Polish name | English explanation | Engine output |
|---|---|---|---|
| 36 | Przychód | Sum of revenue from paid disposal of virtual currencies in the year | `revenue` |
| 37 | Koszty uzyskania przychodów poniesione w roku podatkowym | Costs incurred in the year (art. 22 ust. 14) | `costsYear` |
| 38 | Koszty uzyskania przychodów poniesione w latach ubiegłych i niepotrącone w poprzednim roku podatkowym<sup>7)</sup> | Excess costs from poz. 38 of the 2024 PIT-38(17) | `costsPrior` |
| 39 | Dochód | 36 − (37 + 38) if positive | `income` |
| 40 | Koszty uzyskania przychodów, które nie zostały potrącone w roku podatkowym | (37 + 38) − 36 if positive, carried to the next year | `excessCosts` |
| 41 | Podstawa obliczenia podatku (po zaokrągleniu do pełnych złotych) | poz. 39 rounded to full złoty | `taxBase` |
| 42 | Stawka podatku<sup>6)</sup> | Finoryt uses the statutory rate of 19%. Footnote 6 covers treaty rates. | `rate` |
| 43 | Podatek od dochodów, o których mowa w art. 30b ust. 1a ustawy | 41 × 42 | `tax` |
| 44 | Podatek zapłacony za granicą, o którym mowa w art. 30b ust. 5e i 5f ustawy (przeliczony na złote) | Foreign tax credit in PLN, entered manually (default 0) | `foreignTax` |
| 45 | Podatek należny (po zaokrągleniu do pełnych złotych) | max(0, 43 − 44), rounded to full złoty | `taxDue` |

Part G includes poz. 45 when calculating `PODATEK DO ZAPŁATY` (poz. 51). Finoryt reports the crypto tax from poz. 45.

### Carry-forward by tax year

| Source return | Excess costs | Destination return | Prior costs |
|---|---|---|---|
| 2024 PIT-38(17) | poz. 38 | 2025 PIT-38(18) | poz. 38 |
| 2025 PIT-38(18) | poz. 40 | 2026 PIT-38(18) | poz. 38 |

Page 2 of the 2024 form places excess costs in poz. 38. Page 7 of the 2025 brochure confirms that this amount goes into poz. 38 of the 2025 return. Both sources were checked on 2026-12-01. [Official PIT-38(17)](https://www.gov.pl/attachment/17d2cf10-3b57-4f7a-b37c-5502fdb92899#page=2) · [2025 MF brochure](https://podatki.gov.pl/media/g5ebnm2e/broszura-do-pit-38-za-2025-r.pdf#page=7)

Footnote 7 of PIT-38(18) explains the carry-forward under art. 22 ust. 16. Finoryt identifies excess costs in a snapshot by the `excessCosts` key. For manual entry, use the excess costs from the filed return.

## Tax year 2026 — PIT-38(18) — **provisional rule set**

The Ministry of Finance lists PIT-38(18) for both 2025 and 2026 (checked 2026-12-01). [Official PIT-38 catalogue](https://www.gov.pl/web/finanse/pit-38)

Finoryt reports use semantic field names under the provisional `PL-2026-v1` rule set. Verification of the 2026 filing guidance and rule-set metadata is tracked in [FIN-003](https://github.com/tutuu9/Finoryt/issues/3).

## Tax year 2027

No rules. Engine refuses to produce a summary and shows "year not supported".
