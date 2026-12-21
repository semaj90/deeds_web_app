#!/usr/bin/env python3
"""Read-only CPU-only LDA topic index across all 120 clusters in PG18 openspec_task_summary_v1.

Zero model calls, zero DB writes (BEGIN READ ONLY ... ROLLBACK). Uses DEFAULT_ATLAS_LDA_STOP_WORDS
to suppress prompt/header boilerplate (task, requires, matched, ontology, pairs, code_only, ...).
"""
from __future__ import annotations

import hashlib
import json
import subprocess
import sys
from collections import defaultdict
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))

from parent_atlas_dspy_repair import (  # noqa: E402
    DEFAULT_ATLAS_LDA_STOP_WORDS,
    extract_cluster_subthemes_lda_v1,
)

OUT_DIR = ROOT / ".tmp" / "atlas" / "wave16-all-120-cluster-topics-v1"


def fetch_all_summary_rows() -> list[dict[str, Any]]:
    sql = (
        "BEGIN READ ONLY; "
        "SELECT row_to_json(t)::text FROM ("
        "SELECT COALESCE(canonical_task_key_candidate, task_hash) AS \"taskId\", "
        "cluster_id AS cluster, summary_kind AS kind, summary_text AS summary "
        "FROM public.openspec_task_summary_v1 "
        "WHERE cluster_id IS NOT NULL "
        "ORDER BY cluster_id, summary_kind, canonical_task_key_candidate NULLS LAST, task_hash"
        ") t; "
        "ROLLBACK;"
    )
    res = subprocess.run(
        ["docker", "exec", "-i", "legal-ai-postgres", "psql", "-U", "legal_admin", "-d", "legal_ai_db", "-v", "ON_ERROR_STOP=1", "-At"],
        input=sql, text=True, encoding="utf-8", capture_output=True, check=True,
    )
    return [json.loads(line) for line in res.stdout.splitlines() if line.startswith("{")]


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    rows = fetch_all_summary_rows()
    by_cluster: dict[int, list[dict[str, Any]]] = defaultdict(list)
    by_cluster_ornith: dict[int, list[dict[str, Any]]] = defaultdict(list)
    for r in rows:
        cid = int(r["cluster"])
        if r["kind"] == "EXTRACTIVE":
            by_cluster[cid].append(r)
        elif r["kind"] == "ORNITH":
            by_cluster_ornith[cid].append(r)

    topics: list[dict[str, Any]] = []
    insufficient = 0
    for cid in sorted(by_cluster):
        ext_res = extract_cluster_subthemes_lda_v1(
            by_cluster[cid],
            cluster_id=cid,
            n_topics=2,
            max_features=50,
            top_terms=5,
            random_state=42,
            extra_stop_words=DEFAULT_ATLAS_LDA_STOP_WORDS,
        )
        if ext_res["status"] != "PROPOSAL_ONLY":
            insufficient += 1
        orn_res = None
        if len(by_cluster_ornith.get(cid, [])) >= 3:
            orn_res = extract_cluster_subthemes_lda_v1(
                by_cluster_ornith[cid],
                cluster_id=cid,
                n_topics=2,
                max_features=50,
                top_terms=5,
                random_state=42,
                extra_stop_words=DEFAULT_ATLAS_LDA_STOP_WORDS,
            )
        topics.append({
            "clusterId": cid,
            "extractiveCount": len(by_cluster[cid]),
            "ornithCount": len(by_cluster_ornith.get(cid, [])),
            "extractiveSubthemes": ext_res["subthemes"],
            "ornithSubthemes": orn_res["subthemes"] if orn_res else [],
            "status": ext_res["status"],
        })

    topics_bytes = (json.dumps(topics, indent=2) + "\n").encode("utf-8")
    (OUT_DIR / "cluster-topics.json").write_bytes(topics_bytes)
    topics_sha = "sha256:" + hashlib.sha256(topics_bytes).hexdigest()

    c2 = next((t for t in topics if t["clusterId"] == 2), None)
    c23 = next((t for t in topics if t["clusterId"] == 23), None)
    report = {
        "schema": "atlas.wave16-all-120-cluster-topics.v1",
        "status": "PROPOSAL_ONLY",
        "canonicalAuthority": False,
        "writes": {"postgres": 0, "qdrant": 0, "valkey": 0, "eg2": 0},
        "modelCalls": 0,
        "rowsRead": len(rows),
        "clustersIndexed": len(topics),
        "clustersWithOrnithTopics": sum(1 for t in topics if t["ornithSubthemes"]),
        "insufficientClusters": insufficient,
        "stopWordCount": len(DEFAULT_ATLAS_LDA_STOP_WORDS),
        "clusterTopicsSha256": topics_sha,
        "spotChecks": {"cluster2": c2, "cluster23": c23},
    }
    (OUT_DIR / "report.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
