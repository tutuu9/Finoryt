#!/usr/bin/env python3
"""Convert Bybit EU Tax API ORC part files to JSONL so `finoryt-sync summarize` can read them.

Usage (run from anywhere; paths are outside the repository):
    python -m pip install pyarrow
    python -I scripts/orc-to-jsonl.py <private-sync-dir>/bybit-eu

For every folder containing part-*.orc files, writes <folder>.jsonl next to it.
All values are kept as strings (no float conversion) to preserve decimal precision.
"""
import json
import sys
from pathlib import Path

try:
    import pyarrow.orc as orc
except ImportError:  # pragma: no cover
    sys.exit("pyarrow is required: python -m pip install pyarrow")


def convert(folder: Path) -> int:
    parts = sorted(p for p in folder.iterdir() if p.is_file() and p.name.startswith("part-"))
    if not parts:
        return 0
    out = folder.with_suffix(".jsonl")
    rows = 0
    with out.open("w", encoding="utf-8") as handle:
        for part in parts:
            table = orc.ORCFile(str(part)).read()
            for record in table.to_pylist():
                handle.write(json.dumps({k: (None if v is None else str(v)) for k, v in record.items()}) + "\n")
                rows += 1
    return rows


def main() -> None:
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    root = Path(sys.argv[1]).resolve()
    total = 0
    for folder in sorted(p for p in root.rglob("*") if p.is_dir()):
        count = convert(folder)
        if count:
            print(f"{folder.relative_to(root)}: {count} rows")
            total += count
    print(f"total rows: {total}")


if __name__ == "__main__":
    main()
