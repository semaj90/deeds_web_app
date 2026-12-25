"""Stage-5 Operator Approval Manifest & Pre-Image Planner for OKF Stage-4 Corpora -> PG18 + EG2 RTX.

Read-only planner (ZERO database or Qdrant writes):
  1. Discovers all Stage-4 corpora from `.okf/corpora/corpus-wiki-workboard-v1.yaml`
     and verifies every chunk/card/tuple SHA-256 receipt on disk.
  2. Reads live PostgreSQL 18 pre-image row counts in a single `REPEATABLE READ READ ONLY` transaction.
  3. Probes local service readiness (:18094 EG2 RTX, :8094 EG2 CPU, :8095 NLP/OAK, :8090 llama-server, :6333 Qdrant).
  4. Emits an exact operator-approval manifest + rollback plan under `.tmp/review/okf-stage5-pg18-eg2-upsert-manifest-v1.json`.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import psycopg
import yaml

ROOT = Path(__file__).resolve().parents[2]
WORKBOARD_PATH = ROOT / ".okf/corpora/corpus-wiki-workboard-v1.yaml"
OBO_RECEIPT_PATH = ROOT / ".tmp/atlas/obo-register-tuple-dryrun-v1.json"
DEFAULT_OUT = ROOT / ".tmp/review/okf-stage5-pg18-eg2-upsert-manifest-v1.json"

FP32_768_BYTES_PER_ROW = 768 * 4  # 3,072 bytes raw vector payload


def sha256_file(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def _load_env(repo_root: Path = ROOT) -> None:
    for rel in (".env", ".env.local"):
        p = repo_root / rel
        if not p.exists():
            continue
        for line in p.read_text(encoding="utf-8").splitlines():
            if "=" in line and not line.strip().startswith("#"):
                k, v = line.split("=", 1)
                os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


def _probe_http(url: str, timeout_s: float = 2.0) -> dict[str, Any]:
    try:
        with urllib.request.urlopen(url, timeout=timeout_s) as resp:
            body = resp.read(512).decode("utf-8", errors="replace")
            return {"reachable": True, "status": resp.status, "snippet": body[:160]}
    except Exception as exc:
        return {"reachable": False, "status": None, "error": f"{type(exc).__name__}: {exc}"}


def collect_stage4_manifests_v1(workboard_path: Path = WORKBOARD_PATH, *, repo_root: Path = ROOT) -> list[dict[str, Any]]:
    data = yaml.safe_load(workboard_path.read_text(encoding="utf-8"))
    items: list[dict[str, Any]] = []
    for entry in data.get("entries") or []:
        if int(entry.get("completed_stage", 0)) < 4 or not entry.get("receipt_path"):
            continue
        rp = repo_root / entry["receipt_path"]
        receipt = json.loads(rp.read_text(encoding="utf-8"))
        base = rp.parent
        cards_p = base / "api-kv-proposals-v1.ndjson"
        tuples_p = base / "nary-tuple-proposals-v1.ndjson"
        if sha256_file(cards_p) != receipt["cardsPayloadSha256"]:
            raise ValueError(f"CARDS_DIGEST_MISMATCH:{entry['id']}")
        if sha256_file(tuples_p) != receipt["tuplesPayloadSha256"]:
            raise ValueError(f"TUPLES_DIGEST_MISMATCH:{entry['id']}")
        items.append({
            "corpusId": entry["id"],
            "name": entry["name"],
            "version": entry["version"],
            "featureNamespace": entry["feature_namespace"],
            "receiptPath": entry["receipt_path"],
            "receiptSha256": sha256_file(rp),
            "cards": int(receipt["cards"]),
            "naryTuples": int(receipt["naryTuples"]),
            "cardsPayloadSha256": receipt["cardsPayloadSha256"],
            "tuplesPayloadSha256": receipt["tuplesPayloadSha256"],
            "estimatedFp32VectorBytes": int(receipt["cards"]) * FP32_768_BYTES_PER_ROW,
        })
    return items


def read_pg18_preimage_v1(dsn: str) -> dict[str, int | None]:
    tables = (
        "atlas_external_doc_pages",
        "atlas_external_doc_chunks",
        "atlas_ontology_concepts",
        "atlas_ontology_relations",
        "atlas_ontology_linked_tuples",
        "atlas_hyperedges",
        "atlas_hyperedge_members",
        "codebase_chunk_eg2_embeddings",
    )
    counts: dict[str, int | None] = {}
    with psycopg.connect(dsn, options="-c default_transaction_read_only=on") as conn:
        with conn.cursor() as cur:
            cur.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
            for tbl in tables:
                cur.execute("SELECT to_regclass(%s)", (f"public.{tbl}",))
                if cur.fetchone()[0] is None:
                    counts[tbl] = None
                    continue
                cur.execute(f"SELECT COUNT(*) FROM public.{tbl}")
                counts[tbl] = int(cur.fetchone()[0])
    return counts


def build_stage5_manifest_v1(
    *,
    workboard_path: Path = WORKBOARD_PATH,
    obo_receipt_path: Path = OBO_RECEIPT_PATH,
    dsn: str | None = None,
    probe_services: bool = True,
    repo_root: Path = ROOT,
) -> dict[str, Any]:
    corpora = collect_stage4_manifests_v1(workboard_path, repo_root=repo_root)
    obo = json.loads(obo_receipt_path.read_text(encoding="utf-8"))
    obo_counts = obo.get("counts") or {}

    total_cards = sum(c["cards"] for c in corpora)
    total_tuples = sum(c["naryTuples"] for c in corpora)
    total_fp32_bytes = sum(c["estimatedFp32VectorBytes"] for c in corpora)

    preimage = read_pg18_preimage_v1(dsn) if dsn else None
    services = (
        {
            "eg2_rtx_18094": _probe_http("http://127.0.0.1:18094/health"),
            "eg2_cpu_8094": _probe_http("http://127.0.0.1:8094/health"),
            "nlp_oak_8095": _probe_http("http://127.0.0.1:8095/health"),
            "llama_8090_models": _probe_http("http://127.0.0.1:8090/v1/models"),
            "qdrant_6333": _probe_http("http://127.0.0.1:6333/"),
        }
        if probe_services
        else None
    )

    manifest = {
        "schema": "atlas.okf-stage5-pg18-eg2-upsert-manifest.v1",
        "generatedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        "canonicalAuthority": False,
        "approvalRequired": True,
        "databaseWritesPerformed": False,
        "qdrantWritesPerformed": False,
        "totals": {
            "stage4Corpora": len(corpora),
            "apiKvCards": total_cards,
            "naryTuples": total_tuples,
            "oboTerms": int(obo_counts.get("terms", 0)),
            "oboTuples": int(obo_counts.get("tuples", 0)),
            "estimatedFp32VectorBytes": total_fp32_bytes,
            "estimatedFp32VectorMiB": round(total_fp32_bytes / (1024 * 1024), 2),
        },
        "targetOwners": {
            "eg2Embeddings": "scripts/atlas/build-eg2-index-batch-v1.mts (semantic_768_eg2_trt_rtx_v1 via :18094 RTX)",
            "ontologyTuples": "ontology-linked-tuple-postgres.ts (DOCPIPE-07)",
            "naryHyperedges": "sveltekit-frontend/src/lib/server/atlas/kag-hyperedge-postgres.ts",
            "qdrantFanout": "scripts/atlas/project-eg2-turbo8-lexical-ast-symbol-fanout-v1.mjs",
        },
        "rollbackPlan": {
            "strategy": "Single transaction per corpus; delete only rows tagged with this manifest batch_revision and canonical_authority=false; never mutate ADMITTED rows.",
            "preimageCounts": preimage,
        },
        "serviceReadiness": services,
        "corpora": corpora,
    }
    manifest["manifestSha256"] = hashlib.sha256(
        json.dumps(manifest, sort_keys=True, separators=(",", ":")).encode("utf-8")
    ).hexdigest()
    return manifest


def main() -> int:
    parser = argparse.ArgumentParser(description="Build Stage-5 PG18 upsert & EG2 RTX operator approval manifest.")
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT)
    args = parser.parse_args()
    _load_env()
    manifest = build_stage5_manifest_v1(dsn=os.environ.get("DATABASE_URL"), probe_services=True)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({
        "schema": manifest["schema"],
        "approvalRequired": manifest["approvalRequired"],
        "databaseWritesPerformed": manifest["databaseWritesPerformed"],
        "totals": manifest["totals"],
        "preimageCounts": manifest["rollbackPlan"]["preimageCounts"],
        "serviceReadiness": {k: v["reachable"] for k, v in (manifest["serviceReadiness"] or {}).items()},
        "manifestSha256": manifest["manifestSha256"],
        "outPath": str(args.out),
    }, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
