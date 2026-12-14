#!/usr/bin/env python3
"""
Project OpenSpec owner ledgers (`openspec/changes/*/tasks.md`) into a compact
Parquet table (`.tmp/review/openspec_tasks.parquet`) and query it via `duckdb.exe`
with zero canonical writes.
"""
from __future__ import annotations

import hashlib
import json
import pathlib
import re
import shutil
import subprocess
import time
import polars as pl

REPO_ROOT = pathlib.Path(__file__).resolve().parents[2]
OUT_PARQUET = REPO_ROOT / ".tmp" / "review" / "openspec_tasks.parquet"
TASK_RE = re.compile(r"^- \[(x| )\]\s+(.+)$")


def main() -> None:
    t0 = time.perf_counter()
    rows: list[dict[str, object]] = []
    for ledger in sorted((REPO_ROOT / "openspec" / "changes").glob("*/tasks.md")):
        change_owner = ledger.parent.name
        raw = ledger.read_bytes()
        ledger_sha = f"sha256:{hashlib.sha256(raw).hexdigest()}"
        for lineno, line in enumerate(raw.decode("utf-8", errors="replace").splitlines(), start=1):
            m = TASK_RE.match(line)
            if not m:
                continue
            status = "DONE" if m.group(1) == "x" else "OPEN"
            rows.append(
                {
                    "change_owner": change_owner,
                    "status": status,
                    "line_number": lineno,
                    "task_text": m.group(2)[:240],
                    "ledger_sha256": ledger_sha,
                }
            )

    OUT_PARQUET.parent.mkdir(parents=True, exist_ok=True)
    df = pl.DataFrame(rows)
    df.write_parquet(OUT_PARQUET, compression="zstd")
    build_ms = (time.perf_counter() - t0) * 1000.0

    duckdb_exe = shutil.which("duckdb") or r"C:\Users\james\AppData\Local\Programs\DuckDB\duckdb.exe"
    parquet_posix = OUT_PARQUET.as_posix()
    sql = (
        f"SELECT change_owner, "
        f"COUNT(*) FILTER (WHERE status = 'OPEN') AS open_tasks, "
        f"COUNT(*) FILTER (WHERE status = 'DONE') AS done_tasks "
        f"FROM read_parquet('{parquet_posix}') "
        f"GROUP BY change_owner ORDER BY open_tasks DESC LIMIT 5;"
    )
    t1 = time.perf_counter()
    out = subprocess.check_output([duckdb_exe, "-json", "-c", sql], text=True)
    query_ms = (time.perf_counter() - t1) * 1000.0
    top5 = json.loads(out)

    print(
        json.dumps(
            {
                "status": "PARQUET_PROJECTED_AND_QUERIED",
                "parquetPath": str(OUT_PARQUET),
                "parquetBytes": OUT_PARQUET.stat().st_size,
                "totalRows": df.height,
                "buildMs": round(build_ms, 2),
                "duckdbQueryMs": round(query_ms, 2),
                "top5OpenOwners": top5,
                "canonicalAuthority": False,
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
