"""
Unified EG2 MRL/Latent BYTEA + CUDA/CPU CSR Byte N-Gram + OBO Taxonomy Reranker
+ 8K KAG/DAG Context Stuffing + GeoJSON GraphRAG + Structured Binary gRPC Upsert Pipeline (v1).

Reuses existing owners without duplicating codecs or registries:
- `eg2_mrl_latent_sparse_mlp_bridge_v1` (MRL 768/512/256/128, latent 256/128/64 BYTEA, binary-search threshold, adaptive MLP)
- `aqfb_packet_codec_v1` (64B BFQA header + IsoQuant4 cold-tier binary)
- `feature_label_linked_batch_fixer_v1` (int32 linked-list tuples + ARPC)
- `obo_taxonomy_topk_helpers_v1` (OBO reranking + DSPy/RLM prompt + spherical KMeans)
"""

from __future__ import annotations

from hashlib import sha256
import json
import math
from typing import Any, Mapping, Sequence
import zlib

import numpy as np
import torch

from python.atlas_graph_runtime.aqfb_packet_codec_v1 import encode_aqfb_isoquant4_packet_v1
from python.atlas_graph_runtime.eg2_mrl_latent_sparse_mlp_bridge_v1 import (
    LATENT_DIMS_V1,
    MRL_DIMS_V1,
    adaptive_mlp_backprop_step_v1,
    binary_search_unknown_threshold_v1,
    pack_vectors_bytea_v1,
    project_to_latent_space_v1,
    slice_and_normalize_mrl_all_v1,
    unpack_vectors_bytea_v1,
)
from python.atlas_graph_runtime.feature_label_linked_batch_fixer_v1 import (
    build_feature_label_linked_tuple_packet_v1,
)
from python.atlas_graph_runtime.obo_taxonomy_topk_helpers_v1 import (
    OboTermV1,
    build_rlm_dspy_recommendation_prompt_v1,
    build_unsupervised_cluster_hint_v1,
    rank_recommendation_topk_v1,
)


def _byte_ngram_buckets(text: str, ngram_min: int, ngram_max: int, num_buckets: int) -> dict[int, float]:
    raw = text.lower().encode("utf-8", errors="ignore")
    counts: dict[int, float] = {}
    for n in range(ngram_min, ngram_max + 1):
        if len(raw) < n:
            continue
        for i in range(len(raw) - n + 1):
            b = zlib.crc32(raw[i : i + n]) % num_buckets
            counts[b] = counts.get(b, 0.0) + 1.0
    return counts


def score_byte_ngrams_csr_torch_v1(
    corpus_texts: Sequence[str],
    query_text: str,
    *,
    ngram_min: int = 3,
    ngram_max: int = 5,
    num_buckets: int = 2048,
    prefer_cuda: bool = True,
) -> dict[str, Any]:
    """Scores UTF-8 byte n-grams (3..5) via torch.sparse_csr_tensor on CUDA or CPU."""
    if not corpus_texts:
        return {"device": "cpu", "scores": np.zeros(0, dtype=np.float32), "canonicalAuthority": False}
    device = torch.device("cuda" if (prefer_cuda and torch.cuda.is_available()) else "cpu")

    crow_list: list[int] = [0]
    col_list: list[int] = []
    val_list: list[float] = []
    for text in corpus_texts:
        buckets = _byte_ngram_buckets(text, ngram_min, ngram_max, num_buckets)
        if buckets:
            norm = math.sqrt(sum(v * v for v in buckets.values())) or 1.0
            for b, v in sorted(buckets.items()):
                col_list.append(b)
                val_list.append(v / norm)
        crow_list.append(len(col_list))

    q_buckets = _byte_ngram_buckets(query_text, ngram_min, ngram_max, num_buckets)
    q_vec = np.zeros(num_buckets, dtype=np.float32)
    if q_buckets:
        q_norm = math.sqrt(sum(v * v for v in q_buckets.values())) or 1.0
        for b, v in q_buckets.items():
            q_vec[b] = v / q_norm

    csr = torch.sparse_csr_tensor(
        torch.tensor(crow_list, dtype=torch.int64, device=device),
        torch.tensor(col_list, dtype=torch.int64, device=device),
        torch.tensor(val_list, dtype=torch.float32, device=device),
        size=(len(corpus_texts), num_buckets),
        device=device,
    )
    q_t = torch.from_numpy(q_vec).to(device=device).unsqueeze(1)
    scores = torch.sparse.mm(csr, q_t).squeeze(1).detach().cpu().numpy().astype(np.float32)
    return {
        "device": str(device),
        "scores": scores,
        "canonicalAuthority": False,
    }


def pack_8k_kag_dag_context_v1(
    query: str,
    candidates: Sequence[Mapping[str, Any]],
    linked_head_by_domain: Mapping[str, int],
    next_idx: Sequence[int],
    *,
    dag_edges: Sequence[tuple[str, str]] = (),
    max_tokens: int = 8192,
) -> dict[str, Any]:
    """Topologically orders KAG/DAG candidates + linked-list chains within an 8K token ceiling."""
    if max_tokens <= 0 or max_tokens > 8192:
        raise ValueError(f"INVALID_8K_CONTEXT_BUDGET:{max_tokens}")

    by_id = {str(c["id"]): dict(c) for c in candidates}
    indeg: dict[str, int] = {cid: 0 for cid in by_id}
    children: dict[str, list[str]] = {cid: [] for cid in by_id}
    for parent_id, child_id in dag_edges:
        if parent_id in by_id and child_id in by_id and parent_id != child_id:
            children[parent_id].append(child_id)
            indeg[child_id] += 1

    # Linked-list domain chain priority (lower index = earlier in chain)
    chain_rank: dict[int, int] = {}
    rank = 0
    for head in linked_head_by_domain.values():
        cur = head
        seen_local: set[int] = set()
        while 0 <= cur < len(next_idx) and cur not in seen_local:
            seen_local.add(cur)
            chain_rank[cur] = rank
            rank += 1
            cur = next_idx[cur]

    id_to_pos = {str(c["id"]): i for i, c in enumerate(candidates)}
    ready = sorted(
        [cid for cid, d in indeg.items() if d == 0],
        key=lambda cid: (-float(by_id[cid].get("combinedScore", 0.0)), chain_rank.get(id_to_pos[cid], 999999), cid),
    )
    ordered_ids: list[str] = []
    while ready:
        cur = ready.pop(0)
        ordered_ids.append(cur)
        for nxt in children[cur]:
            indeg[nxt] -= 1
            if indeg[nxt] == 0:
                ready.append(nxt)
        ready.sort(key=lambda cid: (-float(by_id[cid].get("combinedScore", 0.0)), chain_rank.get(id_to_pos[cid], 999999), cid))
    for cid in by_id:
        if cid not in ordered_ids:
            ordered_ids.append(cid)

    used_tokens = 0
    packed_cards: list[dict[str, Any]] = []
    dropped_count = 0
    for cid in ordered_ids:
        item = by_id[cid]
        text = str(item.get("content") or "")
        toks = int(item.get("token_count") or max(1, math.ceil(len(text) / 4)))
        if used_tokens + toks > max_tokens:
            dropped_count += 1
            continue
        used_tokens += toks
        packed_cards.append({
            "id": cid,
            "sourceRef": str(item.get("sourceRef") or item.get("relative_path") or ""),
            "domainClass": str(item.get("domain_class") or "governance"),
            "tokens": toks,
            "score": float(item.get("combinedScore", 0.0)),
        })

    manifest_body = {
        "schema": "atlas.kag-dag-8k-context.v1",
        "query": query.strip(),
        "maxTokens": max_tokens,
        "usedTokens": used_tokens,
        "packedCards": packed_cards,
        "droppedCount": dropped_count,
        "rawHitsPassedToLlm": False,
        "canonicalAuthority": False,
    }
    manifest_body["manifestSha256"] = "sha256:" + sha256(
        json.dumps(manifest_body, sort_keys=True).encode("utf-8")
    ).hexdigest()
    return manifest_body


def build_gpjson_graphrag_projection_v1(
    nodes: Sequence[Mapping[str, Any]],
    edges: Sequence[tuple[str, str, str]] = (),
) -> dict[str, Any]:
    """Builds a non-voting GeoJSON-style GraphRAG projection from SOM/manifold coordinates."""
    features = []
    for n in nodes:
        coords = list(n.get("coords2d") or [0.0, 0.0])
        features.append({
            "type": "Feature",
            "id": str(n["id"]),
            "geometry": {"type": "Point", "coordinates": [float(coords[0]), float(coords[1])]},
            "properties": {
                "sourceRef": str(n.get("sourceRef") or n.get("relative_path") or ""),
                "domainClass": str(n.get("domain_class") or "governance"),
                "oboTerms": list(n.get("obo_terms") or []),
                "fsmTier": str(n.get("fsm_tier") or "WARM"),
            },
        })
    return {
        "type": "FeatureCollection",
        "schema": "atlas.gpjson-graphrag-projection.v1",
        "features": features,
        "edges": [{"from": a, "to": b, "relation": rel} for a, b, rel in edges],
        "nonVotingProjection": True,
        "canonicalAuthority": False,
    }


def build_graph_json_knowledge_projection_v1(
    nodes: Sequence[Mapping[str, Any]],
    edges: Sequence[Mapping[str, Any]] = (),
) -> dict[str, Any]:
    """Builds a Graph JSON (`nodes`/`edges` + CSR adjacency) knowledge projection separate from GeoJSON."""
    norm_nodes: list[dict[str, Any]] = []
    id_to_idx: dict[str, int] = {}
    for idx, node in enumerate(nodes):
        nid = str(node.get("id") or "").strip()
        if not nid:
            raise ValueError(f"GRAPH_JSON_NODE_ID_REQUIRED_AT:{idx}")
        id_to_idx[nid] = idx
        norm_nodes.append({
            "id": nid,
            "type": str(node.get("type") or "chunk"),
            "symbol": str(node.get("symbol") or ""),
            "domain": str(node.get("domain") or "governance"),
            "sourceRef": str(node.get("sourceRef") or node.get("relative_path") or ""),
        })

    n_nodes = len(norm_nodes)
    adj: list[set[int]] = [set() for _ in range(n_nodes)]
    norm_edges: list[dict[str, Any]] = []
    for edge in edges:
        src = str(edge.get("source") or edge.get("from") or "").strip()
        dst = str(edge.get("target") or edge.get("to") or "").strip()
        rel = str(edge.get("relation") or "related_to")
        if src in id_to_idx and dst in id_to_idx:
            adj[id_to_idx[src]].add(id_to_idx[dst])
        norm_edges.append({
            "source": src,
            "target": dst,
            "relation": rel,
            "status": str(edge.get("status") or "proposal"),
        })

    crow = [0]
    col: list[int] = []
    for i in range(n_nodes):
        nbrs = sorted(adj[i])
        col.extend(nbrs)
        crow.append(len(col))

    return {
        "schema": "atlas.graph-json.v1",
        "nodes": norm_nodes,
        "edges": norm_edges,
        "csrAdjacency": {"crow": crow, "col": col, "numNodes": n_nodes},
        "nonVotingProjection": True,
        "canonicalAuthority": False,
    }


def build_structured_binary_grpc_upsert_bundle_v1(
    records: Sequence[Mapping[str, Any]],
    *,
    query_text: str,
    obo_terms: Mapping[str, OboTermV1],
    task_id: str,
    workspace_revision: str,
    dag_edges: Sequence[tuple[str, str]] = (),
    max_context_tokens: int = 8192,
) -> dict[str, Any]:
    """End-to-end non-mutating EG2 MRL/Latent BYTEA + CSR Byte N-Gram + OBO + 8K KAG + gRPC Upsert bundle."""
    if not records:
        raise ValueError("RECORDS_REQUIRED")
    vecs_768 = np.stack([np.asarray(r["vector_768"], dtype=np.float32) for r in records], axis=0)
    mrl_views = slice_and_normalize_mrl_all_v1(vecs_768)
    mrl_bytea = {dim: pack_vectors_bytea_v1(mat, use_fp16=(dim != 768)) for dim, mat in mrl_views.items()}

    latent_views = {ldim: project_to_latent_space_v1(vecs_768, ldim) for ldim in LATENT_DIMS_V1}
    latent_bytea = {ldim: pack_vectors_bytea_v1(mat, use_fp16=True) for ldim, mat in latent_views.items()}

    aqfb_cold = encode_aqfb_isoquant4_packet_v1(mrl_views[128], variant="isoquant_fast", lod_tier=2)
    linked_packet = build_feature_label_linked_tuple_packet_v1(
        [
            {
                "feature_label": r.get("feature_label") or r["relative_path"],
                "domain_class": r.get("domain_class") or "governance",
                "obo_id": r.get("obo_id") or "ATLASDOM:unclassified",
                "confidence": r.get("confidence", 0.5),
            }
            for r in records
        ],
        task_id=task_id,
        workspace_revision=workspace_revision,
    )

    byte_ngram = score_byte_ngrams_csr_torch_v1([str(r["content"]) for r in records], query_text)
    rerank_inputs = [
        {
            "id": str(r["id"]),
            "relative_path": str(r["relative_path"]),
            "content": str(r["content"]),
            "cosine": float(byte_ngram["scores"][i]),
            "domain_class": r.get("domain_class") or "governance",
        }
        for i, r in enumerate(records)
    ]
    ranked = rank_recommendation_topk_v1(query_text, rerank_inputs, obo_terms, k=len(records))
    ranked_by_id = {c["id"]: c for c in ranked}

    kag_candidates = [
        {
            **r,
            "combinedScore": ranked_by_id[str(r["id"])]["combinedScore"],
        }
        for r in records
    ]
    context_8k = pack_8k_kag_dag_context_v1(
        query_text,
        kag_candidates,
        linked_packet["headByDomain"],
        linked_packet["nextIdx"],
        dag_edges=dag_edges,
        max_tokens=max_context_tokens,
    )
    dspy_prompt = build_rlm_dspy_recommendation_prompt_v1(query_text, ranked[:5])

    confidences = [float(r.get("confidence", 0.5)) for r in records]
    cal_flags = [bool(r.get("is_correct_calibration", True)) for r in records]
    unknown_calib = binary_search_unknown_threshold_v1(confidences, cal_flags, min_precision=0.75)

    domain_to_int: dict[str, int] = {}
    y_labels = []
    for r in records:
        dom = str(r.get("domain_class") or "governance")
        if dom not in domain_to_int:
            domain_to_int[dom] = len(domain_to_int) % 6
        y_labels.append(domain_to_int[dom])
    mlp_res = adaptive_mlp_backprop_step_v1(vecs_768, y_labels, num_classes=6, epochs=25, use_isoquant_rotation=True)

    clusters = build_unsupervised_cluster_hint_v1(mrl_views[256], k=min(3, len(records)))
    gpjson = build_gpjson_graphrag_projection_v1(
        [
            {
                "id": str(r["id"]),
                "sourceRef": str(r["relative_path"]),
                "coords2d": [float(clusters["assignments"][i]), float(i)],
                "domain_class": r.get("domain_class") or "governance",
                "obo_terms": ranked_by_id[str(r["id"])]["matchedTermIds"],
                "fsm_tier": "HOT" if i < 2 else "WARM",
            }
            for i, r in enumerate(records)
        ],
        edges=[(a, b, "DEPENDS_ON") for a, b in dag_edges],
    )

    grpc_points = [
        {
            "chunk_id": str(r["id"]),
            "eg2_256": mrl_views[256][i].tolist(),
            "eg2_768": mrl_views[768][i].tolist(),
            "bm25_code_buckets": sorted(_byte_ngram_buckets(str(r["content"]), 3, 5, 2048).keys()),
        }
        for i, r in enumerate(records)
    ]

    return {
        "schema": "atlas.eg2-obo-byte-ngram-8k-upsert-bundle.v1",
        "mrlByteaLengths": {dim: len(blob) for dim, blob in mrl_bytea.items()},
        "mrlBytea": mrl_bytea,
        "latentByteaLengths": {dim: len(blob) for dim, blob in latent_bytea.items()},
        "latentBytea": latent_bytea,
        "aqfbColdPacketSha256": aqfb_cold["packetSha256"],
        "aqfbColdBytes": aqfb_cold["packetBytes"],
        "linkedFeaturePacket": linked_packet,
        "byteNgramDevice": byte_ngram["device"],
        "rankedRecommendations": ranked,
        "context8kManifest": context_8k,
        "dspyPrompt": dspy_prompt,
        "unknownThresholdCalibration": unknown_calib,
        "adaptiveMlpBackprop": mlp_res,
        "gpjsonGraphrag": gpjson,
        "grpcUpsertPoints": grpc_points,
        "canonicalAuthority": False,
        "writesPerformed": False,
    }
