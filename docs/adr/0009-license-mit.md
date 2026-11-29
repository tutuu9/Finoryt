# ADR-0009: MIT license

Status: Accepted (2026-11-29) — decided by the maintainer.

## Comparison (self-hosted web application)

| License | Copyleft | Network use clause | Patent grant | Effect for Finoryt |
|---|---|---|---|---|
| MIT | none | no | no (implicit only) | Maximum adoption and reuse; a hosted fork may stay closed |
| Apache-2.0 | none | no | **yes** | Like MIT + explicit patent grant and NOTICE requirements |
| GPL-3.0 | strong | no | yes | Distribution requires source; SaaS forks may stay closed |
| AGPL-3.0 | strong | **yes** | yes | Hosted forks must publish source; blocks reuse of AGPL projects only if we are not AGPL |

## Decision

MIT, as chosen by the maintainer (draft proposed AGPL-3.0).

## Consequences

- **Dependencies:** MIT/BSD/ISC/Apache-2.0 deps are compatible. **GPL/AGPL code cannot be copied or vendored** into Finoryt (e.g. rotki, BittyTax are AGPL-3.0 — reference only, no code reuse). CI adds a license check rejecting copyleft production dependencies.
- Commercial closed-source hosted forks are allowed; we accept this trade-off for adoption.
- Contributions are accepted under MIT (inbound = outbound), no CLA.
