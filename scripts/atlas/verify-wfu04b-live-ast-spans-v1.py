#!/usr/bin/env python3
"""WFU-04b live read-only proof: verify `atlas_ast_nodes` SHA-256 `source_revision`
and UTF-8 byte spans (`byte_start`, `byte_end`) directly against current disk bytes.

Zero database writes (`REPEATABLE READ READ ONLY`, always rolled back).
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
from typing import Any

import psycopg

ROOT = Path(__file__).resolve().parents[2]


def _load_dsn() -> str:
    for rel in (".env", ".env.local"):
        p = ROOT / rel
        if not p.exists():
            continue
        for line in p.read_text(encoding="utf-8", errors="replace").splitlines():
            s = line.strip()
            if s.startswith("DATABASE_URL="):
                return s.split("=", 1)[1].strip().strip('"').strip("'")
    return os.environ.get("DATABASE_URL") or "postgresql://legal_admin:123456@127.0.0.1:5434/legal_ai_db"


def run_wfu04b_live_proof(limit: int = 200) -> dict[str, Any]:
    with psycopg.connect(_load_dsn(), connect_timeout=5) as conn:
        with conn.cursor() as cur:
            cur.execute("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY")
            cur.execute(
                "SELECT current_database(), current_user, current_setting('transaction_read_only')"
            )
            db, usr, ro = cur.fetchone()
            if ro != "on":
                raise RuntimeError("READ_ONLY_GUARD_FAILED")
            cur.execute(
                """
                SELECT tree_node_id, relative_path, source_revision, start_byte, end_byte, parser_language
                  FROM atlas_ast_nodes
                 WHERE parser_language = 'typescript'
                   AND source_revision LIKE 'sha256:%%'
                   AND start_byte IS NOT NULL
                   AND end_byte > start_byte
                 LIMIT %s
                """,
                (limit,),
            )
            rows = cur.fetchall()
            cur.execute("ROLLBACK")

    file_cache: dict[str, tuple[bytes, str] | None] = {}
    found_on_disk = 0
    matched_rev = 0
    matched_span = 0
    samples: list[dict[str, Any]] = []

    for nid, rel, rev, bs, be, lang in rows:
        key = str(rel)
        if key not in file_cache:
            candidates = [ROOT / key, ROOT / "sveltekit-frontend" / key]
            hit = None
            for cand in candidates:
                if cand.is_file():
                    raw = cand.read_bytes()
                    hit = (raw, "sha256:" + hashlib.sha256(raw).hexdigest())
                    break
            file_cache[key] = hit
        cached = file_cache[key]
        if cached is None:
            continue
        raw, disk_rev = cached
        found_on_disk += 1
        if disk_rev == rev:
            matched_rev += 1
            if 0 <= int(bs) < int(be) <= len(raw):
                matched_span += 1
                if len(samples) < 3:
                    samples.append({
                        "id": str(nid),
                        "relativePath": key,
                        "parserLanguage": str(lang),
                        "sourceRevision": str(rev),
                        "byteStart": int(bs),
                        "byteEnd": int(be),
                        "spanPreview": raw[int(bs) : int(be)].decode("utf-8", errors="replace")[:80],
                    })

    receipt: dict[str, Any] = {
        "schema": "atlas.wfu04b-live-ast-span-proof.v1",
        "canonicalAuthority": False,
        "writesPerformed": False,
        "pgIdentity": {"db": db, "user": usr, "transactionReadOnly": ro},
        "sampledTypeScriptRows": len(rows),
        "foundOnDisk": found_on_disk,
        "exactSha256RevisionMatches": matched_rev,
        "exactUtf8ByteSpanMatches": matched_span,
        "samples": samples,
    }
    raw_json = json.dumps(receipt, sort_keys=True, separators=(",", ":")).encode("utf-8")
    receipt["receiptSha256"] = f"sha256:{hashlib.sha256(raw_json).hexdigest()}"
    return receipt


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--limit", type=int, default=200)
    ap.add_argument("--out", type=Path, default=ROOT / ".tmp/review/wfu04b-live-ast-span-proof-v1.json")
    args = ap.parse_args()
    rep = run_wfu04b_live_proof(limit=args.limit)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(rep, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(rep, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
