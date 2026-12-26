# Roadmap

Primary interface: Telegram chat bot + Mini App ([ADR-0011](adr/0011-telegram-primary-interface.md)); exchanges via read-only APIs ([ADR-0010](adr/0010-api-first-exchanges.md)). Live tracker: [GitHub issue #53](https://github.com/tutuu9/Finoryt/issues/53).

| Stage | Goal | Status (2026-11-29) |
|---|---|---|
| 0. Research & Architecture | Implementation-ready spec | done; real-account verification pending (#1) |
| 1. Core Foundation | Monorepo, API, DB, auth, credentials, CI | done except Docker Compose stack (#13) and CI hardening (#14) |
| 2. First end-to-end (OKX EU API) | Sync → operations → review → PIT-38 snapshot | backend done (#16–#19, #21–#23); CSV export (#24), archive (#20) open |
| 2b. Telegram interface | Bot (linking, summary, sync, review count, settings) + Mini App auth + web app screens inside Telegram | **next** — #54–#57, #11 |
| 3. Sources & reconciliation | Bybit EU, MEXC, banks, matching, manual operations, carry-forward | — |
| 4. Calendar & public MVP | Deadlines and reminders via the bot, security pass, VPS deployment with HTTPS, release v0.1.0 | — |
| 5. Extensions | PDF/XLSX, ICS, scheduled sync, 2027 rules, Earn/staking rules | scheduled sync implemented (#50) |

Tax-year timeline: PIT-38 for **2026** is filed 15 Feb – 30 Apr 2027 — the Telegram MVP should be usable by **early February 2027**.
