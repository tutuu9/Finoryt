# PIT-38 field mapping

## Tax year 2025 — PIT-38(18) — **verified** (S3 brochure, pages 6–7; S4)

Polish names below follow the brochure's wording; the exact on-form labels are to be checked against the PIT-38(18) form PDF before release.

| Poz. | Polish name | English explanation | Engine output |
|---|---|---|---|
| 36 | Przychód | Sum of revenue from paid disposal of virtual currencies in the year | `revenue` |
| 37 | Koszty uzyskania przychodów (poniesione w roku) | Costs incurred in the year (art. 22 ust. 14) | `costsYear` |
| 38 | Koszty uzyskania przychodów poniesione w latach ubiegłych i nieodliczone | Previous return's poz. 40 (for 2025: poz. 38 of PIT-38 for 2024 per brochure wording ⚠, see note) | `costsPrior` |
| 39 | Dochód | 36 − (37 + 38) if positive | `income` |
| 40 | Koszty niepotrącone (nadwyżka kosztów) | (37 + 38) − 36 if positive; carried to next year | `excessCosts` |
| 41 | Podstawa obliczenia podatku | poz. 39 rounded to full złoty | `taxBase` |
| 42 | Stawka podatku | 19% | `rate` |
| 43 | Podatek od dochodów, o których mowa w art. 30b ust. 1a | 41 × 42 | `tax` |
| 44 | Podatek zapłacony za granicą (art. 30b ust. 5e i 5f) | Foreign tax credit — default 0, manual | `foreignTax` |
| 45 | Podatek należny | 43 − 44, rounded to full złoty | `taxDue` |

Part G (poz. 51 "do zapłaty") aggregates all parts of the return; Finoryt shows only the crypto contribution (poz. 45) and states that other parts are outside its scope.

**Note on poz. 38 for 2025:** the brochure says to enter "kwotę z poz. 38 zeznania PIT-38 złożonego za 2024 r." — the carry-forward amount must be taken from the field that held *unused costs* in the 2024 form. Field numbering differed between form versions; Finoryt stores carry-forward by **semantic key** (`excessCosts`), not by field number, and asks the user to confirm the amount from their filed return. ⚠ verify against the PIT-38(17) form.

## Tax year 2026 — form **not yet published** (as of 2026-11-29)

- Rule set `PL-2026-v1` reuses the 2025 semantics (R1–R7 unchanged per secondary sources; rate 19%).
- Field numbers are shown **only after** the MF publishes the 2026 form/brochure. Until then the UI shows semantic names (Przychód, Koszty…, Dochód…) with status *"form not yet verified — field numbers provisional"*.
- Action: monitor <https://www.podatki.gov.pl/podatki-osobiste/pit/formularze-pit> (form usually published in December) and update this file + rule set metadata.

## Tax year 2027

No rules. Engine refuses to produce a summary and shows "year not supported".
