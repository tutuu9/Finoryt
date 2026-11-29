# Repository layout and CI

## Layout (target; created incrementally)

```text
finoryt/
├── apps/{api,web}
├── packages/{shared,ledger,tax-engine/poland,importers,integrations/*,database}
├── tests/{fixtures/synthetic,e2e}
├── docs/
├── scripts/
├── .github/{workflows,ISSUE_TEMPLATE}
├── compose.yaml, compose.dev.yaml, .env.example
└── AGENTS.md, CLAUDE.md, CONTRIBUTING.md, CODE_OF_CONDUCT.md, SECURITY.md, LICENSE, README.md, CHANGELOG.md
```

## Workflows

| Workflow | Trigger | Jobs |
|---|---|---|
| `docs-check` (exists) | push/PR | markdownlint, gitleaks, forbidden real-data file types |
| `ci` (Core Foundation) | push/PR | install (pnpm, frozen lockfile) → lint → typecheck → unit → integration (Testcontainers) → build |
| `e2e` | PR to main, nightly | compose up → Playwright PL/EN |
| `codeql` | weekly + PR | JS/TS analysis |
| `release` | tag `v*` | build & push images to GHCR (`ghcr.io/tutuu9/finoryt-api`, `-web`), SBOM, GitHub Release from CHANGELOG |
| Dependabot | weekly | npm, GitHub Actions, Docker |
| License check | in `ci` | reject GPL/AGPL production deps (ADR-0009) |

## Conventions

- Branches: `main` protected; `feat/*`, `fix/*`, `docs/*`, `chore/*`.
- Conventional Commits; release-please or changesets for SemVer + CHANGELOG (decide in Core Foundation).
- Pin third-party Actions by major (later by SHA).
