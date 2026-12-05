#!/usr/bin/env python3
"""
Pass 2 + Pass 3 -> Contextual KAG / DAG / HyperGraphRAG ACE JSON Packet Populator (v1).

Combines:
  - Pass 2 (`pass2-reviewed-feature-mapping-v1.json`): task_id -> relevant files, byte spans,
    symbol identities, OBO CURIEs, and OKF topic IDs.
  - Pass 3 (`PG18 semantic_768_eg2_trt_rtx_v1` + `torch.svd_lowrank(rank=5)`): 5D SVD `[]`
    vectors with explicit availability masks (`m_eg2`, never imputed).
  - Existing Gemma4 summaries (`.tmp/gemma4-summaries-5k.ndjson`) by `source_ref` where present.

Emits `PROPOSAL_ONLY` KAG/DAG/HyperGraphRAG nodes, n-ary hyperedges, DAG edges, and
ARPC-verified ACE JSON packets (`canonicalAuthority: false`, `writesPerformed: false`).
"""
from __future__ import annotations

import hashlib
import json
import os
import sys
from collections import defaultdict
from pathlib import Path
from typing import Any

import numpy as np
import psycopg
import torch
import torch.nn.functional as F

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

from python.atlas_graph_runtime.duckdb_bytea_rpc_packet_v1 import (  # noqa: E402
    decode_rpc_packet_v1,
    encode_rpc_packet_v1,
)

PASS2_PATH = ROOT / ".tmp" / "atlas" / "pass2-reviewed-feature-mapping-v1.json"
SUMMARIES_PATH = ROOT / ".tmp" / "gemma4-summaries-5k.ndjson"
OUT_JSON = ROOT / ".tmp" / "atlas" / "kag-dag-hypergraphrag-ace-packets-v1.json"
OUT_NDJSON = ROOT / ".tmp" / "atlas" / "kag-dag-hypergraphrag-ace-packets-v1.ndjson"
DATABASE_URL = os.getenv("ATLAS_DATABASE_URL", "postgresql://legal_admin:123456@127.0.0.1:5434/legal_ai_db")


def parse_vec(text: str) -> list[float]:
    return [float(x) for x in text.strip().lstrip("[").rstrip("]").split(",")]


def main() -> int:
    torch.manual_seed(42)
    pass2 = json.loads(PASS2_PATH.read_text(encoding="utf-8"))
    declarations = pass2.get("declarations", [])
    if not declarations:
        raise SystemExit("NO_PASS2_DECLARATIONS")

    # Optional summary lookup by source_ref (non-promotional)
    summary_by_ref: dict[str, str] = {}
    if SUMMARIES_PATH.exists():
        for line in SUMMARIES_PATH.read_text(encoding="utf-8").splitlines():
            if not line.strip():
                continue
            row = json.loads(line)
            ref = str(row.get("source_ref") or "").strip()
            summ = str(row.get("summary") or "").strip()
            if ref and summ and ref not in summary_by_ref:
                summary_by_ref[ref] = summ[:240]

    # Group Pass 2 declarations by task_id
    by_task: dict[str, list[dict[str, Any]]] = defaultdict(list)
    all_paths: set[str] = set()
    for d in declarations:
        tid = str(d.get("taskId") or d.get("taskRef") or "unknown")
        by_task[tid].append(d)
        if d.get("sourcePath"):
            all_paths.add(str(d["sourcePath"]))

    # Query PG18 semantic_768_eg2_trt_rtx_v1 for exact relative_path embeddings
    eg2_by_path: dict[str, list[float]] = {}
    with psycopg.connect(DATABASE_URL) as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT DISTINCT ON (relative_path) relative_path, embedding::text
                FROM public.codebase_chunk_eg2_embeddings
                WHERE representation_id = 'semantic_768_eg2_trt_rtx_v1'
                  AND relative_path = ANY(%s)
                  AND embedding IS NOT NULL
                ORDER BY relative_path, source_id
                """,
                (sorted(all_paths),),
            )
            for rel, vtext in cur.fetchall():
                eg2_by_path[str(rel)] = parse_vec(str(vtext))

    # Build task-level matrix for Pass 3 5D SVD (mean over available EG2 vectors, else masked)
    task_ids = sorted(by_task.keys())
    task_vecs: list[list[float]] = []
    task_eg2_masks: list[int] = []
    for tid in task_ids:
        vecs = [eg2_by_path[d["sourcePath"]] for d in by_task[tid] if d.get("sourcePath") in eg2_by_path]
        if vecs:
            mean_vec = np.mean(np.asarray(vecs, dtype=np.float32), axis=0).tolist()
            task_vecs.append(mean_vec)
            task_eg2_masks.append(1)
        else:
            task_vecs.append([0.0] * 768)
            task_eg2_masks.append(0)

    mat = torch.tensor(task_vecs, dtype=torch.float32)
    q_rank = min(5, mat.shape[0], mat.shape[1])
    u, s, _v = torch.svd_lowrank(mat, q=q_rank, niter=2)
    proj_l2 = F.normalize(u * s, p=2, dim=-1)

    hyperedges: list[dict[str, Any]] = []
    dag_edges: list[dict[str, Any]] = []
    ace_packets: list[dict[str, Any]] = []

    for idx, tid in enumerate(task_ids):
        decls = by_task[tid]
        paths = sorted({str(d["sourcePath"]) for d in decls if d.get("sourcePath")})
        symbols = sorted({str(d["symbolIdentity"]) for d in decls if d.get("symbolIdentity")})
        curies = sorted({str(c) for d in decls for c in (d.get("oakCurieHints") or [])})
        topics = sorted({str(t) for d in decls for t in (d.get("relatedOkfTopicIds") or [])})
        file_summaries = {p: summary_by_ref[p] for p in paths if p in summary_by_ref}
        svd_5d = [round(float(x), 6) for x in proj_l2[idx].tolist()] if task_eg2_masks[idx] == 1 else None

        he_id = "he:" + hashlib.sha256(f"{tid}:{'|'.join(paths)}".encode("utf-8")).hexdigest()[:16]
        hyperedges.append(
            {
                "hyperedgeId": he_id,
                "tupleType": "TASK_DECLARATION_KAG_V1",
                "taskId": tid,
                "participants": {
                    "task": [tid],
                    "files": paths,
                    "symbols": symbols,
                    "oboTerms": curies,
                    "okfTopics": topics,
                },
            }
        )
        for p in paths:
            dag_edges.append({"src": tid, "dst": p, "edgeType": "RECOMMENDS_FILE"})
        for d in decls:
            if d.get("sourcePath") and d.get("symbolIdentity"):
                dag_edges.append(
                    {
                        "src": str(d["sourcePath"]),
                        "dst": str(d["symbolIdentity"]),
                        "edgeType": "DECLARES_SYMBOL",
                        "lineNumber": d.get("lineNumber"),
                    }
                )

        ace_packets.append(
            {
                "schema": "atlas.kag-dag-ace-packet.v1",
                "canonicalAuthority": False,
                "writesPerformed": False,
                "authority": "PROPOSAL_ONLY",
                "taskId": tid,
                "taskRef": decls[0].get("taskRef"),
                "hyperedgeId": he_id,
                "relevantFiles": paths,
                "symbolIdentities": symbols,
                "oakCuries": curies,
                "okfTopics": topics,
                "fileSummaries": file_summaries,
                "svd5d": svd_5d,
                "availabilityMask": {"m_eg2": task_eg2_masks[idx]},
                "featureLabelProposal": None,
            }
        )

    bundle = {
        "schema": "atlas.kag-dag-hypergraphrag-ace-bundle.v1",
        "canonicalAuthority": False,
        "writesPerformed": False,
        "authority": "PROPOSAL_ONLY",
        "taskCount": len(ace_packets),
        "tasksWithEg2Svd5d": sum(task_eg2_masks),
        "hyperedgeCount": len(hyperedges),
        "dagEdgeCount": len(dag_edges),
        "svdSingularValues5d": [round(float(x), 6) for x in s.tolist()],
        "hyperedges": hyperedges,
        "dagEdges": dag_edges,
        "acePackets": ace_packets,
    }

    arpc_bytes = encode_rpc_packet_v1(bundle)
    decoded = decode_rpc_packet_v1(arpc_bytes)
    bundle["arpcByteaBytes"] = len(arpc_bytes)
    bundle["arpcRoundtripOk"] = decoded.get("taskCount") == len(ace_packets)

    OUT_JSON.parent.mkdir(parents=True, exist_ok=True)
    OUT_JSON.write_text(json.dumps(bundle, indent=2) + "\n", encoding="utf-8")
    OUT_NDJSON.write_text("\n".join(json.dumps(p) for p in ace_packets) + "\n", encoding="utf-8")

    print(
        json.dumps(
            {
                "schema": bundle["schema"],
                "outJson": str(OUT_JSON.relative_to(ROOT)),
                "outNdjson": str(OUT_NDJSON.relative_to(ROOT)),
                "taskCount": bundle["taskCount"],
                "tasksWithEg2Svd5d": bundle["tasksWithEg2Svd5d"],
                "hyperedgeCount": bundle["hyperedgeCount"],
                "dagEdgeCount": bundle["dagEdgeCount"],
                "svdSingularValues5d": bundle["svdSingularValues5d"],
                "arpcByteaBytes": bundle["arpcByteaBytes"],
                "arpcRoundtripOk": bundle["arpcRoundtripOk"],
            },
            indent=2,
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
