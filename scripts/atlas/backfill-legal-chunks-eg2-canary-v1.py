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
import urllib.request
from pathlib import Path
from typing import Any

import psycopg

REPRESENTATION_ID_DEFAULT = "semantic_768_eg2_trt_rtx_v1"
AUTH_ENV = "ATLAS_LEGAL_EG2_BACKFILL_AUTHORIZED"

TABLE_CONFIGS: dict[str, dict[str, str]] = {
    "legal_chunks": {
        "source": "public.legal_chunks",
        "target": "public.legal_chunks_eg2_embeddings",
        "fk_col": "chunk_id",
        "text_col": "chunk_text",
    },
    "legal_glossary": {
        "source": "public.legal_glossary",
        "target": "public.legal_glossary_eg2_embeddings",
        "fk_col": "glossary_id",
        "text_col": "definition",
    },
}


def probe_eg2_endpoints(urls: dict[str, str], timeout_s: float = 3.0) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for name, url in urls.items():
        try:
            with urllib.request.urlopen(url, timeout=timeout_s) as resp:
                body = json.loads(resp.read().decode("utf-8"))
                out[name] = {
                    "reachable": resp.status == 200,
                    "httpStatus": resp.status,
                    "status": body.get("status"),
                    "provider": body.get("provider"),
                    "modelId": body.get("model_id"),
                    "embeddingDimension": body.get("embedding_dimension"),
                    "device": body.get("device"),
                }
        except Exception as err:
            out[name] = {"reachable": False, "httpStatus": 0, "error": str(err)[:120]}
    return out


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
    table_key: str,
    limit: int,
    representation_id: str,
    model_revision: str,
    probe_eg2: bool,
    out_path: Path | None,
) -> dict[str, Any]:
    cfg = TABLE_CONFIGS[table_key]
    src, tgt, fk_col, text_col = cfg["source"], cfg["target"], cfg["fk_col"], cfg["text_col"]
    with psycopg.connect(dsn) as conn:
        with conn.cursor() as cur:
            cur.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
            cur.execute(f"SELECT COUNT(*) FROM {src}")
            total_rows = int(cur.fetchone()[0])
            cur.execute(
                f"SELECT COUNT(*) FROM {tgt} WHERE representation_id = %s",
                (representation_id,),
            )
            already_embedded = int(cur.fetchone()[0])
            cur.execute(
                f"""
                SELECT lc.id::text, lc.{text_col}
                FROM {src} lc
                WHERE lc.{text_col} IS NOT NULL
                  AND length(trim(lc.{text_col})) > 0
                  AND NOT EXISTS (
                    SELECT 1 FROM {tgt} e
                    WHERE e.{fk_col} = lc.id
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
            fk_col: row_id,
            "byteLength": len(text.encode("utf-8")),
            "contentHash": _sha256_text(text),
            "inputSha256": _sha256_text(text),
        }
        for row_id, text in rows
    ]
    manifest: dict[str, Any] = {
        "schema": "atlas.legal-eg2-backfill-canary.v1",
        "mode": "DRY_RUN_READ_ONLY",
        "writesPerformed": False,
        "canonicalTable": src,
        "targetSidecar": tgt,
        "representationId": representation_id,
        "modelRevision": model_revision or None,
        "totalSourceRows": total_rows,
        "alreadyEmbeddedInSidecar": already_embedded,
        "selectedCandidateCount": len(candidates),
        "candidates": candidates,
        "productionCutover": False,
    }
    if probe_eg2:
        manifest["eg2Endpoints"] = probe_eg2_endpoints({
            "eg2Go8097": "http://127.0.0.1:8097/health",
            "eg2Cpu8094": "http://127.0.0.1:8094/health",
            "eg2Trt18094": "http://127.0.0.1:18094/health",
        })
    manifest["manifestSha256"] = _sha256_text(
        json.dumps(manifest, sort_keys=True, separators=(",", ":"))
    )
    if out_path is not None:
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    return manifest


def main() -> int:
    parser = argparse.ArgumentParser(description="Legal EG2 backfill canary (dry-run default)")
    parser.add_argument("--table", choices=sorted(TABLE_CONFIGS.keys()), default="legal_chunks")
    parser.add_argument("--limit", type=int, default=100)
    parser.add_argument("--representation-id", default=REPRESENTATION_ID_DEFAULT)
    parser.add_argument("--model-revision", default="")
    parser.add_argument("--eg2-url", default="http://127.0.0.1:18094")
    parser.add_argument("--probe-eg2", action="store_true")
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
        table_key=args.table,
        limit=max(1, min(args.limit, 1000)),
        representation_id=args.representation_id,
        model_revision=args.model_revision,
        probe_eg2=args.probe_eg2,
        out_path=out_path,
    )
    print(json.dumps({
        "mode": manifest["mode"],
        "canonicalTable": manifest["canonicalTable"],
        "targetSidecar": manifest["targetSidecar"],
        "totalSourceRows": manifest["totalSourceRows"],
        "alreadyEmbeddedInSidecar": manifest["alreadyEmbeddedInSidecar"],
        "selectedCandidateCount": manifest["selectedCandidateCount"],
        "representationId": manifest["representationId"],
        **({"eg2Endpoints": manifest["eg2Endpoints"]} if "eg2Endpoints" in manifest else {}),
        "manifestSha256": manifest["manifestSha256"],
        "out": str(out_path) if out_path else None,
    }, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
