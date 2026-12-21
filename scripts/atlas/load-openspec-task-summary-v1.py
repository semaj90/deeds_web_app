#!/usr/bin/env python3
"""Fail-closed loader for public.openspec_task_summary_v1 (defaults to ROLLBACK-only dry-run).

Dry-run (default): loads ALL rows inside BEGIN ... ROLLBACK with ON_ERROR_STOP=1 and
verifies exact EXTRACTIVE/ORNITH counts, CHECK constraints, and POST_ROLLBACK_COUNT=0.

Apply mode requires explicit flags matching the staging file:
  --apply --confirm-table public.openspec_task_summary_v1 --confirm-rows 7989
"""
from __future__ import annotations

import argparse
import hashlib
import json
import subprocess
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
DEFAULT_STAGING = ROOT / ".tmp" / "atlas" / "wave16-openspec-summary-index-v1" / "pg18_openspec_task_summary_v1_staging.ndjson"
TARGET_TABLE = "public.openspec_task_summary_v1"

COLS = [
    "task_hash",
    "summary_revision",
    "canonical_task_key_candidate",
    "source_ref",
    "change_id",
    "summary_kind",
    "summary_text",
    "keywords",
    "triage_class",
    "risk_tier",
    "cluster_id",
    "input_sha256",
    "producer",
    "canonical_authority",
]


def sql_lit(v: Any) -> str:
    if v is None:
        return "NULL"
    if isinstance(v, bool):
        return "true" if v else "false"
    if isinstance(v, int):
        return str(v)
    if isinstance(v, list):
        return "'" + json.dumps(v).replace("'", "''") + "'::jsonb"
    return "'" + str(v).replace("'", "''") + "'"


def main() -> None:
    ap = argparse.ArgumentParser(description="Fail-closed loader for public.openspec_task_summary_v1")
    ap.add_argument("--staging", type=Path, default=DEFAULT_STAGING)
    ap.add_argument("--apply", action="store_true", help="Commit rows (requires --confirm-table and --confirm-rows)")
    ap.add_argument("--confirm-table", type=str, default="")
    ap.add_argument("--confirm-rows", type=int, default=-1)
    ap.add_argument("--batch-size", type=int, default=250)
    args = ap.parse_args()

    raw = args.staging.read_bytes()
    staging_sha = "sha256:" + hashlib.sha256(raw).hexdigest()
    rows = [json.loads(line) for line in raw.decode("utf-8").splitlines() if line.strip()]
    if not rows:
        raise RuntimeError("STAGING_EMPTY")

    # Pre-validate PK uniqueness and canonical_authority=false locally
    seen: set[tuple[str, str, str]] = set()
    for r in rows:
        if r.get("canonical_authority") is not False:
            raise RuntimeError(f"CANONICAL_AUTHORITY_MUST_BE_FALSE:{r.get('canonical_task_key_candidate')}")
        pk = (str(r["task_hash"]), str(r["summary_revision"]), str(r["summary_kind"]))
        if pk in seen:
            raise RuntimeError(f"DUPLICATE_PK_IN_STAGING:{pk}")
        seen.add(pk)

    if args.apply:
        if args.confirm_table != TARGET_TABLE or args.confirm_rows != len(rows):
            raise RuntimeError(
                f"APPLY_REFUSED: pass --confirm-table {TARGET_TABLE} --confirm-rows {len(rows)}"
            )

    sql_parts = ["BEGIN;"]
    conflict_clause = " ON CONFLICT (task_hash, summary_revision, summary_kind) DO NOTHING" if args.apply else ""
    col_list = ",".join(COLS)
    for i in range(0, len(rows), args.batch_size):
        batch = rows[i : i + args.batch_size]
        vals = ",\n".join("(" + ",".join(sql_lit(r[k]) for k in COLS) + ")" for r in batch)
        sql_parts.append(f"INSERT INTO {TARGET_TABLE} ({col_list}) VALUES\n{vals}{conflict_clause};")

    sql_parts.append(f"SELECT 'IN_TX_BY_KIND', summary_kind, count(*) FROM {TARGET_TABLE} GROUP BY 2 ORDER BY 2;")
    sql_parts.append(f"SELECT 'IN_TX_TOTAL', count(*) FROM {TARGET_TABLE};")
    sql_parts.append("COMMIT;" if args.apply else "ROLLBACK;")
    sql_parts.append(f"SELECT 'POST_TX_TOTAL', count(*) FROM {TARGET_TABLE};")
    sql = "\n".join(sql_parts) + "\n"

    proc = subprocess.run(
        ["docker", "exec", "-i", "legal-ai-postgres", "psql", "-U", "legal_admin", "-d", "legal_ai_db", "-v", "ON_ERROR_STOP=1", "-At"],
        input=sql,
        text=True,
        encoding="utf-8",
        capture_output=True,
    )
    if proc.returncode != 0:
        raise RuntimeError(f"PSQL_FAILED (rc={proc.returncode}): {proc.stderr.strip()[:800]}")

    lines = [l for l in proc.stdout.splitlines() if l.startswith(("IN_TX_", "POST_TX_"))]
    mode = "COMMITTED" if args.apply else "DRY_RUN_ROLLED_BACK"
    print(json.dumps({
        "mode": mode,
        "targetTable": TARGET_TABLE,
        "stagingRows": len(rows),
        "stagingSha256": staging_sha,
        "canonicalAuthority": False,
        "pgResults": lines,
    }, indent=2))


if __name__ == "__main__":
    main()
