# ADR-0012: No in-app Bybit EU sync until ORC can be read without heavy native dependencies

Status: Accepted (2026-12-01) — proposed in #26, maintainer may revisit.

## Context

Bybit EU documents only the asynchronous Tax API v3, which returns reports as ORC `part-*` files on S3 (format inferred from the official `pandas.read_orc` sample). The ledger mapper (`packages/integrations/src/bybit-eu/map.ts`) is ready and expects rows with string values, as produced by `scripts/orc-to-jsonl.py`.

Options evaluated (npm registry checked 2026-12-01: `orc-js`, `node-orc`, `apache-orc`, `@apache-arrow/orc` do not exist; `orc` is an unrelated flow-control library; Apache Arrow JS has no ORC reader):

| Option | Cost | Verdict |
|---|---|---|
| Pure-JS ORC reader from npm | none maintained | not available |
| Own minimal ORC decoder (protobuf footer, RLE v1/v2, zlib/snappy/zstd streams) | several hundred lines of binary parsing for a format not confirmed as a contract | rejected for now |
| Python + pyarrow sidecar in the Docker image | ~100–150 MB extra image size, second runtime to patch and secure | rejected without a real file proving the format |
| Native Node bindings (Arrow C++ / DuckDB extension) | native build per platform, large binaries | rejected |
| Keep CLI download + `scripts/orc-to-jsonl.py`, then map the JSONL | no new dependency | **chosen** |

## Decision

- In-app sync for `BYBIT_EU` stays disabled: the API keeps returning `SOURCE_SYNC_NOT_SUPPORTED`.
- Supported path: `finoryt-sync bybit-eu` → `scripts/orc-to-jsonl.py` → `mapBybitEu`.
- Revisit when a real Bybit EU export confirms the format and compression codec; a small decoder limited to the observed codec becomes reasonable then.

## Consequences

- Bybit EU users need Python once per sync until this is revisited.
- The mapper is independent of the transport and can be wired into an upload/import flow without changes.
