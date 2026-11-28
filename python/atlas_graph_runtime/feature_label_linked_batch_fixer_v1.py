"""Feature-label domain KV + contiguous linked-list tuple packing, offline ACE/MsgPack
packet synthesis, and KMeans-grouped batch agentic error-fixing 0-100% progress planner (v1).

Closes the gap between:
  - `step1_ast_obo_nibble_rpc_v1.py` (OBO + nibbles + ARPC/Arrow)
  - `obo_taxonomy_topk_helpers_v1.py` (spherical KMeans + DSPy/RLM prompt)
  - `dspy_agentic_error_fixer.py` (`task_id` repair batches)

Strictly `PROPOSAL_ONLY` (`canonicalAuthority=False`, `writesPerformed=False`).
"""

from __future__ import annotations

from hashlib import sha256
import json
from typing import Any, Mapping, Sequence

import numpy as np
import torch

from python.atlas_graph_runtime.duckdb_bytea_rpc_packet_v1 import encode_rpc_packet_v1
from python.atlas_graph_runtime.obo_taxonomy_topk_helpers_v1 import (
    build_unsupervised_cluster_hint_v1,
)
from python.atlas_graph_runtime.step1_ast_obo_nibble_rpc_v1 import pack_nibbles_v1


def build_feature_label_linked_tuple_packet_v1(
    tuples: Sequence[Mapping[str, Any]],
    *,
    task_id: str,
    workspace_revision: str,
) -> dict[str, Any]:
    """Pack `(feature_label, domain_class, obo_id)` tuples into KV dict + int32 linked-list arrays + ARPC."""
    if not task_id.strip():
        raise ValueError("TASK_ID_REQUIRED")

    kv_dict: dict[str, int] = {}
    head_by_domain: dict[str, int] = {}
    next_idx = [-1] * len(tuples)
    domain_codes: list[int] = []
    confidence_nibbles: list[int] = []

    domain_vocab: dict[str, int] = {}
    for idx, item in enumerate(tuples):
        fl = str(item.get("feature_label") or f"unknown_{idx}")
        dom = str(item.get("domain_class") or "governance")
        obo_id = str(item.get("obo_id") or "ATLASDOM:unclassified")
        conf = max(0.0, min(1.0, float(item.get("confidence") or 0.0)))

        key = f"{fl}|{dom}|{obo_id}"
        if key not in kv_dict:
            kv_dict[key] = idx
        if dom not in domain_vocab:
            domain_vocab[dom] = len(domain_vocab)
        domain_codes.append(domain_vocab[dom])
        confidence_nibbles.append(max(0, min(15, int(round(conf * 15.0)))))

        # Prepend onto per-domain singly-linked list over contiguous indices
        next_idx[idx] = head_by_domain.get(dom, -1)
        head_by_domain[dom] = idx

    # Pack into contiguous PyTorch ATen-compatible int32 tensor + packed 4-bit nibbles
    linked_tensor = torch.tensor(
        [[i, domain_codes[i], next_idx[i]] for i in range(len(tuples))],
        dtype=torch.int32,
    ) if tuples else torch.empty((0, 3), dtype=torch.int32)
    packed_nibbles = pack_nibbles_v1(confidence_nibbles)

    ace_packet = {
        "schema": "atlas.offline-ace-feature-label-packet.v1",
        "taskId": task_id,
        "workspaceRevision": workspace_revision,
        "kvCount": len(kv_dict),
        "headByDomain": head_by_domain,
        "nextIdx": next_idx,
        "nibbleBytesHex": packed_nibbles.hex(),
        "linkedTensorShape": list(linked_tensor.shape),
        "canonicalAuthority": False,
        "writesPerformed": False,
    }
    arpc_bytes = encode_rpc_packet_v1(ace_packet, compression="zlib")
    ace_packet["arpcSha256"] = "sha256:" + sha256(arpc_bytes).hexdigest()
    ace_packet["arpcBytesLen"] = len(arpc_bytes)
    return ace_packet


def plan_batch_agentic_error_fix_kmeans_v1(
    *,
    task_id: str,
    file_records: Sequence[Mapping[str, Any]],
    file_vectors: np.ndarray,
    query_vector: np.ndarray,
    completed_file_ids: Sequence[str] = (),
    k_clusters: int = 3,
) -> dict[str, Any]:
    """Group relevant files via spherical KMeans and compute 0-100% ranked task_id progress."""
    if not task_id.strip():
        raise ValueError("TASK_ID_REQUIRED")
    if len(file_records) == 0 or len(file_records) != file_vectors.shape[0]:
        raise ValueError("FILE_RECORDS_VECTOR_MISMATCH")

    q = np.asarray(query_vector, dtype=np.float32).ravel()
    q_norm = float(np.linalg.norm(q))
    if q_norm <= 1e-12 or not np.isfinite(q).all():
        raise ValueError("QUERY_VECTOR_INVALID")
    q_unit = q / q_norm

    vecs = np.ascontiguousarray(file_vectors, dtype=np.float32)
    v_norms = np.linalg.norm(vecs, axis=1, keepdims=True)
    v_unit = vecs / np.where(v_norms > 1e-12, v_norms, 1.0)
    sims = (v_unit @ q_unit).astype(np.float32)

    cluster_info = build_unsupervised_cluster_hint_v1(v_unit, k=k_clusters)
    assignments = cluster_info["assignments"]
    done_set = set(completed_file_ids)

    groups: dict[int, list[dict[str, Any]]] = {}
    for idx, rec in enumerate(file_records):
        fid = str(rec.get("id") or idx)
        cid = int(assignments[idx])
        groups.setdefault(cid, []).append({
            "id": fid,
            "sourceRef": str(rec.get("source_ref") or rec.get("relative_path") or ""),
            "featureLabel": str(rec.get("feature_label") or "unclassified"),
            "relevanceScore": round(float(sims[idx]), 6),
            "completed": fid in done_set,
        })

    ranked_groups: list[dict[str, Any]] = []
    for cid, items in groups.items():
        items.sort(key=lambda x: (-x["relevanceScore"], x["id"]))
        mean_rel = sum(x["relevanceScore"] for x in items) / max(1, len(items))
        done_cnt = sum(1 for x in items if x["completed"])
        pct = round((done_cnt / max(1, len(items))) * 100.0, 2)
        ranked_groups.append({
            "clusterId": cid,
            "meanRelevance": round(mean_rel, 6),
            "progressPct": pct,
            "files": items,
        })
    ranked_groups.sort(key=lambda g: (-g["meanRelevance"], g["clusterId"]))

    total_files = len(file_records)
    total_done = sum(1 for rec in file_records if str(rec.get("id") or "") in done_set)
    overall_pct = round((total_done / max(1, total_files)) * 100.0, 2)

    plan = {
        "schema": "atlas.batch-agentic-error-fix-kmeans-plan.v1",
        "taskId": task_id,
        "overallProgressPct": overall_pct,
        "completedFiles": total_done,
        "totalFiles": total_files,
        "clusterCount": len(ranked_groups),
        "rankedGroups": ranked_groups,
        "canonicalAuthority": False,
        "writesPerformed": False,
    }
    plan["planSha256"] = "sha256:" + sha256(json.dumps(plan, sort_keys=True).encode("utf-8")).hexdigest()
    return plan
