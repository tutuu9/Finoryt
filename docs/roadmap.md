# Roadmap

| Stage | Goal | Exit criteria | Status |
|---|---|---|---|
| 0. Research & Architecture | Implementation-ready spec | This `docs/` set; real export structures verified; advisor questions sent | **in progress** (docs done 2026-11-29; file verification pending) |
| 1. Core Foundation | Skeleton that builds and deploys | pnpm monorepo, api/web/worker, PostgreSQL+Prisma, auth, i18n PL/EN, Compose, CI green | — |
| 2. First end-to-end | OKX EU **API** → PIT-38 summary (ADR-0010) | Acceptance criteria in [scope.md](scope.md) | read-only API clients + sync CLI for OKX EU, Bybit EU, MEXC done (2026-11-29); real-account run pending |
| 3. Sources & reconciliation | Bybit EU and MEXC mapping, Revolut, ZEN, exchange file formats, manual entry, transfer matching, carry-forward, completeness checks | Reconciliation tests green; coverage panel per source | — |
| 4. Calendar & public MVP | Exports, reminders, docs, security review, Docker release `v0.1.0` | [release-constraints.md](release-constraints.md) satisfied | — |
| 5. Extensions | Read-only API sync where confirmed, PDF/XLSX, ICS, Telegram, new tax years | Per feature | — |

Tax-year timeline: PIT-38 for **2026** is filed 15 Feb – 30 Apr 2027 — stage 4 should be released by **early February 2027** to be useful for that filing; the 2026 form must be verified as soon as MF publishes it.
