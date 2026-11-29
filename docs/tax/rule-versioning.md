# Rule-set versioning

A **rule set** is an immutable, code-defined bundle identified by `country-taxYear-revision`, e.g. `PL-2025-v1`, `PL-2026-v1`.

```ts
interface RuleSetMeta {
  id: 'PL-2026-v1';
  country: 'PL';
  taxYear: 2026;
  form: { code: 'PIT-38'; version: '18' | null; verified: boolean };
  status: 'supported' | 'provisional' | 'unsupported';
  rate: '0.19';                         // Decimal string
  rounding: { taxBase: 'PLN_HALF_UP_0'; taxDue: 'PLN_HALF_UP_0' };
  fieldMap: Record<SemanticField, string | null>; // null = number not verified
  fxRule: 'NBP_A_MID_LAST_BUSINESS_DAY_BEFORE';
  sources: { id: string; url: string; checkedAt: string }[];
  assumptions: string[];
  deadlines: { filingFrom: string; filingTo: string; paymentBy: string; timezone: 'Europe/Warsaw' };
}
```

Rules:

1. A published rule set is never edited; corrections produce `-v2`. Old snapshots keep referencing `-v1`.
2. A snapshot stores `ruleSetId`, engine package version, input hash and output.
3. Status `provisional` → every summary is labeled preliminary; field numbers hidden where `fieldMap` is null.
4. Adding a year requires: sources, form verification, deadlines, fixtures in `reference-calculations.md`, and a reviewer sign-off note.
5. Asset qualification table is versioned separately (`asset-qualification@date`) and referenced by the snapshot.
