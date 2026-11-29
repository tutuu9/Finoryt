# Security Policy

## Reporting a vulnerability

Please **do not open a public issue** for security problems. Use GitHub's private vulnerability reporting: *Security → Report a vulnerability* on this repository. We aim to acknowledge reports within 7 days.

Include: affected version/commit, reproduction steps, impact. Never attach real financial statements — use synthetic data.

## Supported versions

Finoryt has no released versions yet. Once released, only the latest minor version receives security fixes.

## Data handling principles

- Integrations are **read-only**. Finoryt never places orders, initiates payments or withdrawals, and never asks for seed phrases, private keys or third-party passwords.
- API credentials are stored encrypted at rest and masked in logs.
- Uploaded files are treated as untrusted input (size/row limits, no formula execution, CSV-injection escaping on export).
- Every report, operation and document is access-checked by owner on the backend, including background jobs.
- No mandatory telemetry in self-hosted mode.

Threat model: [docs/security/threat-model.md](docs/security/threat-model.md).
