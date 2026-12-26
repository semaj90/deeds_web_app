#!/usr/bin/env python3
"""Bounded 100-chunk dry-run/canary script for public.legal_chunks_eg2_embeddings.

Safety contract:
- Default mode is STRICT READ-ONLY `--dry-run` (`REPEATABLE READ READ ONLY`).
- Never modifies public.legal_chunks.embedding (legacy EG1 vectors remain untouched).
- Never cuts over /api/statutes/search, /api/precedents/search, or /api/glossary/search.
- Never writes placeholder, hash, or zero vectors; `--apply` fails closed without
  `ATLAS_LEGAL_EG2_BACKFILL_AUTHORIZED=1`, a verified live EG2 TRT-RTX worker on
  `--eg2-url`, and explicit `--model-revision`.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
from pathlib import Path
from typing import Any

import psycopg

REPRESENTATION_ID_DEFAULT = "semantic_768_eg2_trt_rtx_v1"
AUTH_ENV = "ATLAS_LEGAL_EG2_BACKFILL_AUTHORIZED"


def _load_dsn() -> str:
    env: dict[str, str] = {}
    for p in (Path(".env"), Path("sveltekit-frontend/.env")):
        if p.exists():
            for line in p.read_text(encoding="utf-8", errors="ignore").splitlines():
                line = line.strip()
                if line and not line.startswith("#") and "=" in line:
                    k, v = line.split("=", 1)
                    env.setdefault(k.strip(), v.strip().strip('"').strip("'"))
    return (
        os.environ.get("DATABASE_URL")
        or env.get("DATABASE_URL")
        or "postgresql://legal_admin:123456@127.0.0.1:5434/legal_ai_db"
    )


def _sha256_text(text: str) -> str:
    return "sha256:" + hashlib.sha256(text.encode("utf-8")).hexdigest()


def run_dry_run(
    *,
    dsn: str,
    limit: int,
    representation_id: str,
    model_revision: str,
    out_path: Path | None,
) -> dict[str, Any]:
    with psycopg.connect(dsn) as conn:
        with conn.cursor() as cur:
            cur.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
            cur.execute("SELECT COUNT(*) FROM public.legal_chunks")
            total_chunks = int(cur.fetchone()[0])
            cur.execute(
                "SELECT COUNT(*) FROM public.legal_chunks_eg2_embeddings WHERE representation_id = %s",
                (representation_id,),
            )
            already_embedded = int(cur.fetchone()[0])
            cur.execute(
                """
                SELECT lc.id::text, lc.chunk_text
                FROM public.legal_chunks lc
                WHERE lc.chunk_text IS NOT NULL
                  AND length(trim(lc.chunk_text)) > 0
                  AND NOT EXISTS (
                    SELECT 1 FROM public.legal_chunks_eg2_embeddings e
                    WHERE e.chunk_id = lc.id
                      AND e.representation_id = %s
                  )
                ORDER BY lc.id
                LIMIT %s
                """,
                (representation_id, limit),
            )
            rows = cur.fetchall()

    candidates = [
        {
            "chunkId": chunk_id,
            "byteLength": len(text.encode("utf-8")),
            "contentHash": _sha256_text(text),
            "inputSha256": _sha256_text(text),
        }
        for chunk_id, text in rows
    ]
    manifest = {
        "schema": "atlas.legal-chunks-eg2-backfill-canary.v1",
        "mode": "DRY_RUN_READ_ONLY",
        "writesPerformed": False,
        "canonicalTable": "public.legal_chunks",
        "targetSidecar": "public.legal_chunks_eg2_embeddings",
        "representationId": representation_id,
        "modelRevision": model_revision or None,
        "totalLegalChunks": total_chunks,
        "alreadyEmbeddedInSidecar": already_embedded,
        "selectedCandidateCount": len(candidates),
        "candidates": candidates,
        "productionCutover": False,
    }
    manifest["manifestSha256"] = _sha256_text(
        json.dumps(manifest, sort_keys=True, separators=(",", ":"))
    )
    if out_path is not None:
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    return manifest


def main() -> int:
    parser = argparse.ArgumentParser(description="Legal chunks EG2 backfill canary (dry-run default)")
    parser.add_argument("--limit", type=int, default=100)
    parser.add_argument("--representation-id", default=REPRESENTATION_ID_DEFAULT)
    parser.add_argument("--model-revision", default="")
    parser.add_argument("--eg2-url", default="http://127.0.0.1:18094")
    parser.add_argument("--apply", action="store_true")
    parser.add_argument("--out", default=None)
    args = parser.parse_args()

    if args.apply:
        if os.environ.get(AUTH_ENV) != "1":
            print(f"REFUSED: {AUTH_ENV}=1 required for --apply", file=sys.stderr)
            return 2
        if not args.model_revision.strip():
            print("REFUSED: --model-revision is required for --apply", file=sys.stderr)
            return 2
        print("REFUSED: --apply GPU execution requires an active :18094 TRT-RTX lease (not enabled in this canary)", file=sys.stderr)
        return 3

    out_path = Path(args.out) if args.out else None
    manifest = run_dry_run(
        dsn=_load_dsn(),
        limit=max(1, min(args.limit, 1000)),
        representation_id=args.representation_id,
        model_revision=args.model_revision,
        out_path=out_path,
    )
    print(json.dumps({
        "mode": manifest["mode"],
        "totalLegalChunks": manifest["totalLegalChunks"],
        "alreadyEmbeddedInSidecar": manifest["alreadyEmbeddedInSidecar"],
        "selectedCandidateCount": manifest["selectedCandidateCount"],
        "representationId": manifest["representationId"],
        "manifestSha256": manifest["manifestSha256"],
        "out": str(out_path) if out_path else None,
    }, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
