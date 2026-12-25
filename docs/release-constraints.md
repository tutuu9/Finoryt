# Public release constraints

Before tagging the first public MVP (`v0.1.0`):

1. Every summary carries the label **"Wstępne wyliczenie / Preliminary calculation — not tax advice"** until a doradca podatkowy has reviewed the rules (advisor-questions answered and linked).
2. Only years with `status: supported` show field numbers; `provisional` years show semantic names only.
3. Unsupported product types (Earn, staking, futures, airdrops…) are never auto-classified; their presence makes the report preliminary.
4. README lists supported sources with verification status and known gaps.
5. Security: threat-model mitigations for import, IDOR, credentials and CSV injection implemented and tested; secret scanning green; no real data in history (`git log` scan).
6. Self-hosting docs: install, first access, HTTPS, backup/restore tested once on a clean 2 vCPU/2 GB VM with measured RAM.
7. Demo data and screenshots are synthetic.
8. No telemetry; no outbound calls except NBP, explicitly configured exchange, broker and Telegram APIs, and public OKX EU daily prices when the user asks for them ([ADR-0014](adr/0014-portfolio-value.md)).
