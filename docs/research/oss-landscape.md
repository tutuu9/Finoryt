# Open-source landscape and libraries

Checked 2026-11-29 from maintainer knowledge; **licenses and versions must be re-verified on the package page before adding a dependency.**

## Similar projects (reference only)

| Project | License | Relevance | Reuse |
|---|---|---|---|
| rotki | AGPL-3.0 | Self-hosted portfolio + tax reports, many exchange importers | Ideas for importer design; **no code reuse** (copyleft vs MIT) |
| BittyTax | AGPL-3.0 | UK crypto tax CLI, spreadsheet-driven import | Ideas only |
| RP2 / DaLI | Apache-2.0 | Privacy-focused crypto tax engine (US/other countries), plugin per country | Architecture of country plugins; code reusable with NOTICE, but FIFO/lot model does not fit PL |
| Commercial PL tools (Koinly, Blockpit, Waltio, CoinTracking) | proprietary | Their public import guides document export menus and limits | Use as hints only; official docs prevail |

Conclusion: no existing OSS tool implements the Polish annual cost pool (poz. 36–40) with NBP art. 11a conversion and bank evidence; the tax engine, ledger and adapters are Finoryt-specific.

## Libraries (candidates)

| Need | Candidate | License | Notes |
|---|---|---|---|
| Decimal | decimal.js | MIT | Same type as Prisma Decimal |
| CSV parse | papaparse or csv-parse | MIT | Streaming, worker-friendly |
| XLSX parse | exceljs | MIT | Avoid npm `xlsx` (stale on npm, known CVEs; newer builds distributed outside npm) |
| ORC (Bybit Tax API) | — | — | No mature JS ORC reader known; options: ask users to convert, or a small sidecar — **defer**, file exports first |
| Dates/timezones | date-fns + date-fns-tz, or Temporal polyfill | MIT | Europe/Warsaw explicit |
| Validation | zod | MIT | Shared web/API |
| Jobs | pg-boss | MIT | ADR-0007 |
| Auth | Better Auth | MIT | ADR-0008 |
| i18n | next-intl | MIT | PL/EN |
| UI | Tailwind, shadcn/ui, TanStack Table/Query, React Hook Form | MIT | |
| Tests | Vitest, Supertest, Playwright, Testcontainers | MIT / Apache-2.0 | |
