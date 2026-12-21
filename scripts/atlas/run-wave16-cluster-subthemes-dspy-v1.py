#!/usr/bin/env python3
"""Read-only PG18 cluster LDA sub-theme extraction + single-slot DSPy/Ornith synthesis.

Reads public.openspec_task_summary_v1 inside BEGIN READ ONLY ... ROLLBACK (zero DB writes).
Synthesizes Cluster 2 (EXTRACTIVE, 43 tasks) and Cluster 23 (ORNITH, 34 prose tasks) using
existing owner python/parent_atlas_dspy_repair.py. Strictly PROPOSAL_ONLY.
"""
from __future__ import annotations

import hashlib
import json
import subprocess
import sys
import time
import urllib.request
from pathlib import Path
from typing import Any

import dspy

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))

from parent_atlas_dspy_repair import (  # noqa: E402
    build_cluster_subtheme_summary_program_v1,
    extract_cluster_subthemes_lda_v1,
)

OUT_DIR = ROOT / ".tmp" / "atlas" / "wave16-cluster-subthemes-dspy-v1"
ATLAS_GLOSSARY_HINT = (
    "Parent Atlas terminology (software/legal-AI repo, NOT biology): "
    "NES/CHROM = compact indexed JSON/LDJSON evidence cards and 8-byte metadata descriptors; "
    "ACE = Agentic Context Engineering bounded packet (<=4096 tokens); "
    "EG2 = EmbeddingGemma 2 canonical 768D dense vector; "
    "MRL512/256/128 = Matryoshka nested projections; "
    "PFB1 = 104B-header packed bitset+nibble buffer; "
    "THV1 = 4x4x6 int4 tensor tile; ARPC = MessagePack/LZ4 binary RPC; "
    "OBO/OAK = controlled ontology vocabulary; RRF = reciprocal rank fusion."
)


def fetch_cluster_rows(cluster_id: int, summary_kind: str) -> list[dict[str, Any]]:
    sql = (
        "BEGIN READ ONLY; "
        "SELECT row_to_json(t)::text FROM ("
        "SELECT COALESCE(canonical_task_key_candidate, task_hash) AS \"taskId\", "
        "cluster_id AS cluster, summary_text AS summary "
        "FROM public.openspec_task_summary_v1 "
        f"WHERE cluster_id = {int(cluster_id)} AND summary_kind = '{summary_kind}' "
        "ORDER BY canonical_task_key_candidate NULLS LAST, task_hash"
        ") t; "
        "ROLLBACK;"
    )
    res = subprocess.run(
        ["docker", "exec", "-i", "legal-ai-postgres", "psql", "-U", "legal_admin", "-d", "legal_ai_db", "-v", "ON_ERROR_STOP=1", "-At"],
        input=sql, text=True, encoding="utf-8", capture_output=True, check=True,
    )
    return [json.loads(line) for line in res.stdout.splitlines() if line.startswith("{")]


def resolve_8090_model_and_check_idle() -> str:
    with urllib.request.urlopen("http://127.0.0.1:8090/slots", timeout=5) as r:
        slots = json.loads(r.read().decode("utf-8"))
    if any(s.get("is_processing") for s in slots):
        raise RuntimeError("SLOTS_BUSY_8090")
    with urllib.request.urlopen("http://127.0.0.1:8090/v1/models", timeout=5) as r:
        models = json.loads(r.read().decode("utf-8")).get("data") or []
    if not models:
        raise RuntimeError("NO_MODEL_ON_8090")
    return str(models[0]["id"])


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    model_id = resolve_8090_model_and_check_idle()

    lm = dspy.LM(
        f"openai/{model_id}",
        model_type="chat",
        api_base="http://127.0.0.1:8090/v1",
        api_key="local",
        temperature=0.0,
        max_tokens=300,
        cache=False,
    )
    dspy.configure(lm=lm, adapter=dspy.ChatAdapter(use_json_adapter_fallback=False))
    synthesizer = build_cluster_subtheme_summary_program_v1()

    targets = [(2, "EXTRACTIVE"), (23, "ORNITH")]
    outputs: list[dict[str, Any]] = []
    for cid, kind in targets:
        rows = fetch_cluster_rows(cid, kind)
        lda_out = extract_cluster_subthemes_lda_v1(
            rows, cluster_id=cid, n_topics=2, max_features=50, top_terms=5, random_state=42
        )
        t0 = time.perf_counter()
        pred = synthesizer(
            cluster_id=str(cid),
            summary_kind=kind,
            task_count=str(lda_out["docCount"]),
            subthemes_json=json.dumps(lda_out["subthemes"]),
            sample_summaries_json=json.dumps(lda_out["sampleTasks"][:6]),
            domain_glossary=ATLAS_GLOSSARY_HINT,
        )
        lat_ms = (time.perf_counter() - t0) * 1000.0
        outputs.append({
            "clusterId": cid,
            "summaryKind": kind,
            "lda": lda_out,
            "synthesis": {
                "clusterTitle": str(getattr(pred, "cluster_title", "")).strip(),
                "executiveSummary": str(getattr(pred, "executive_summary", "")).strip(),
                "recommendedNextAction": str(getattr(pred, "recommended_next_action", "")).strip(),
                "latencyMs": round(lat_ms, 1),
            },
            "canonicalAuthority": False,
            "dispatchAuthorized": False,
        })

    payload = {
        "schema": "atlas.wave16-cluster-subthemes-dspy.v1",
        "modelId": model_id,
        "modelType": "chat",
        "canonicalAuthority": False,
        "dispatchAuthorized": False,
        "writes": {"postgres": 0, "qdrant": 0, "valkey": 0, "eg2": 0},
        "clusters": outputs,
    }
    raw = (json.dumps(payload, indent=2) + "\n").encode("utf-8")
    (OUT_DIR / "report.json").write_bytes(raw)
    print(json.dumps({**payload, "sha256": "sha256:" + hashlib.sha256(raw).hexdigest()}, indent=2))


if __name__ == "__main__":
    main()
