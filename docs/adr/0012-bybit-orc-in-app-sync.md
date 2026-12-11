# ADR-0012: No in-app Bybit EU sync until ORC can be read without heavy native dependencies

Status: Accepted (2026-12-01); revised 2026-12-03 — in-app sync enabled (see Revision).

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

## Revision (2026-12-03): in-app sync enabled with Python + pyarrow

A real Bybit EU export confirmed the format: ORC written by the Java writer (writer version 7) with **Snappy** compression, one `part-*` file per report window. The maintainer chose the Python sidecar option over a hand-written decoder:

- The runtime image installs `python3` and a virtual environment with `pyarrow==26.0.1` (`/opt/orc`, path in `BYBIT_ORC_PYTHON`).
- The worker downloads the reports into a private temporary folder, runs `scripts/orc-to-jsonl.py`, maps the JSONL with `mapBybitEu` and deletes the folder.
- `BYBIT_EU` sync is enabled in the API, web app and bot. Image size grows by roughly 150 MB.
- Errors: `ORC_CONVERTER_UNAVAILABLE` (Python missing) and `ORC_CONVERSION_FAILED` (file not readable) fail the run without storing data.
