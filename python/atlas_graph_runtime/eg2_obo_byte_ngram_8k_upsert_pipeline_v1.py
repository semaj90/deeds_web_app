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
import re
from typing import Any, Mapping, Sequence
import zlib

import numpy as np
import torch

from python.atlas_graph_runtime.aqfb_packet_codec_v1 import encode_aqfb_isoquant4_packet_v1
from python.atlas_graph_runtime.eg2_mrl_latent_sparse_mlp_bridge_v1 import (
    LATENT_DIMS_V1,
    MRL_DIMS_V1,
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
    rank_recommendation_topk_v1,
)
from python.atlas_compute.unsupervised_topology_tang_pipeline_v1 import run_som_4d_topology_pass_v1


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
    prefer_cuda: bool = False,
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


def build_source_scoped_lexical_ngram_feature_evidence_v1(
    record: Mapping[str, Any],
    *,
    min_order: int = 2,
    max_order: int = 4,
    max_occurrences: int = 128,
) -> list[dict[str, Any]]:
    """Bind lexical word n-gram proposals to exact UTF-8 byte spans and supplied feature identity.

    This is not a model-token remapper: it does not invent tokenizer IDs or replace
    the native tokenizer's TokenFeatureMap. It verifies internal envelope consistency;
    caller-supplied identity is not independently admitted by this function.
    """
    required = (
        "packetKey", "sourceRef", "sourceRevision", "workspaceRevision",
        "contentSha256", "feature_id", "feature_label", "feature_label_revision", "content",
    )
    missing = [name for name in required if record.get(name) is None or str(record.get(name)).strip() == ""]
    if missing:
        raise ValueError("LEXICAL_NGRAM_BINDING_FIELDS_MISSING:" + ",".join(missing))
    if not isinstance(record["content"], str):
        raise ValueError("LEXICAL_NGRAM_CONTENT_MUST_BE_TEXT")
    content = record["content"]
    raw = content.encode("utf-8", errors="strict")
    if len(raw) > 1_048_576:
        raise ValueError("LEXICAL_NGRAM_CONTENT_LIMIT_EXCEEDED")
    actual_digest = sha256(raw).hexdigest()
    if str(record["contentSha256"]).removeprefix("sha256:") != actual_digest:
        raise ValueError("LEXICAL_NGRAM_CONTENT_DIGEST_MISMATCH")
    if not 1 <= min_order <= max_order <= 8 or not 1 <= max_occurrences <= 4096:
        raise ValueError("LEXICAL_NGRAM_LIMIT_INVALID")

    symbol_evidence = _validate_symbol_evidence_spans_v1(record, raw)

    tokens = list(re.finditer(r"[^\W_]+(?:['’][^\W_]+)*", content, flags=re.UNICODE))
    char_to_byte = [0] * (len(content) + 1)
    for char_index, character in enumerate(content):
        char_to_byte[char_index + 1] = char_to_byte[char_index] + len(character.encode("utf-8"))
    evidence: list[dict[str, Any]] = []
    for order in range(min_order, max_order + 1):
        for start in range(max(0, len(tokens) - order + 1)):
            stop = start + order - 1
            first, last = tokens[start], tokens[stop]
            normalized = " ".join(match.group(0).casefold() for match in tokens[start : stop + 1])
            byte_start = char_to_byte[first.start()]
            byte_end = char_to_byte[last.end()]
            if raw[byte_start:byte_end].decode("utf-8", errors="strict") != content[first.start():last.end()]:
                raise ValueError("LEXICAL_NGRAM_BYTE_SPAN_READBACK_MISMATCH")
            evidence.append({
                "schema": "atlas.source-scoped-lexical-ngram-feature-evidence.v1",
                "ngramRevision": f"atlas.lexical-word-ngram-{min_order}-{max_order}.v1",
                "ngramOrder": order,
                "ngramSha256": sha256(normalized.encode("utf-8")).hexdigest(),
                "packetKey": str(record["packetKey"]),
                "sourceRef": str(record["sourceRef"]),
                "sourceRevision": str(record["sourceRevision"]),
                "workspaceRevision": str(record["workspaceRevision"]),
                "contentSha256": actual_digest,
                "byteStart": byte_start,
                "byteEnd": byte_end,
                "featureId": str(record["feature_id"]),
                "featureLabel": str(record["feature_label"]),
                "featureLabelRevision": str(record["feature_label_revision"]),
                "symbolVersionIds": sorted({
                    item["symbolVersionId"]
                    for item in symbol_evidence
                    if byte_start < item["byteEnd"] and item["byteStart"] < byte_end
                }),
                "nativeTokenId": None,
                "status": "PROPOSAL_ONLY",
                "canonicalAuthority": False,
            })
            if len(evidence) >= max_occurrences:
                return evidence
    return evidence


def _validate_symbol_evidence_spans_v1(
    record: Mapping[str, Any],
    raw_content: bytes,
) -> list[dict[str, Any]]:
    """Validate supplied registry references against this exact chunk envelope.

    This checks the caller's reference, revision, digest, producer metadata and byte
    range. It does not query atlas_symbol_versions or independently admit a symbol.
    """
    raw_symbols = record.get("symbolEvidence", ())
    if not isinstance(raw_symbols, Sequence) or isinstance(raw_symbols, (str, bytes)):
        raise ValueError("SYMBOL_EVIDENCE_SHAPE_INVALID")
    if len(raw_symbols) > 512:
        raise ValueError("SYMBOL_EVIDENCE_LIMIT_EXCEEDED")
    normalized: list[dict[str, Any]] = []
    allowed_sources = {"TREE_SITTER_CST", "AST_GREP", "LSP"}
    by_symbol_id: dict[str, tuple[str, str, int, int]] = {}
    for index, symbol in enumerate(raw_symbols):
        if not isinstance(symbol, Mapping):
            raise ValueError(f"SYMBOL_EVIDENCE_SHAPE_INVALID:{index}")
        required = (
            "symbolVersionId", "packetKey", "sourceRef", "workspaceRevision", "symbolName", "symbolKind",
            "provider", "producerRevision", "sourceRevision", "contentSha256", "byteStart", "byteEnd",
        )
        missing = [field for field in required if symbol.get(field) is None or str(symbol.get(field)).strip() == ""]
        if missing:
            raise ValueError(f"SYMBOL_EVIDENCE_FIELDS_MISSING:{index}:" + ",".join(missing))
        provider = str(symbol["provider"])
        if provider not in allowed_sources:
            raise ValueError(f"SYMBOL_EVIDENCE_PROVIDER_INVALID:{index}")
        symbol_source_revision = str(symbol["sourceRevision"])
        if not re.fullmatch(r"sha256:[a-f0-9]{64}", symbol_source_revision):
            raise ValueError(f"SYMBOL_EVIDENCE_SOURCE_REVISION_INVALID:{index}")
        if symbol_source_revision != record.get("sourceRevision"):
            raise ValueError(f"SYMBOL_EVIDENCE_SOURCE_REVISION_MISMATCH:{index}")
        if str(symbol["packetKey"]) != str(record.get("packetKey")):
            raise ValueError(f"SYMBOL_EVIDENCE_PACKET_KEY_MISMATCH:{index}")
        if str(symbol["sourceRef"]) != str(record.get("sourceRef")):
            raise ValueError(f"SYMBOL_EVIDENCE_SOURCE_REF_MISMATCH:{index}")
        if str(symbol["workspaceRevision"]) != str(record.get("workspaceRevision")):
            raise ValueError(f"SYMBOL_EVIDENCE_WORKSPACE_REVISION_MISMATCH:{index}")
        if str(symbol["contentSha256"]).removeprefix("sha256:") != sha256(raw_content).hexdigest():
            raise ValueError(f"SYMBOL_EVIDENCE_CONTENT_DIGEST_MISMATCH:{index}")
        start, end = symbol["byteStart"], symbol["byteEnd"]
        if not isinstance(start, int) or isinstance(start, bool) or not isinstance(end, int) or isinstance(end, bool):
            raise ValueError(f"SYMBOL_EVIDENCE_SPAN_INVALID:{index}")
        if start < 0 or end <= start or end > len(raw_content):
            raise ValueError(f"SYMBOL_EVIDENCE_SPAN_INVALID:{index}")
        try:
            span_text = raw_content[start:end].decode("utf-8", errors="strict")
        except UnicodeDecodeError as exc:
            raise ValueError(f"SYMBOL_EVIDENCE_SPAN_NOT_UTF8_BOUNDARY:{index}") from exc
        if str(symbol["symbolName"]).casefold() not in span_text.casefold():
            raise ValueError(f"SYMBOL_EVIDENCE_SYMBOL_NAME_NOT_IN_SPAN:{index}")
        symbol_id = str(symbol["symbolVersionId"])
        symbol_identity = (str(symbol["symbolName"]), str(symbol["symbolKind"]), start, end)
        prior_identity = by_symbol_id.get(symbol_id)
        if prior_identity is not None and prior_identity != symbol_identity:
            raise ValueError(f"SYMBOL_EVIDENCE_IDENTITY_CONFLICT:{index}")
        by_symbol_id[symbol_id] = symbol_identity
        normalized.append({
            "symbolVersionId": symbol_id,
            "packetKey": str(symbol["packetKey"]),
            "sourceRef": str(symbol["sourceRef"]),
            "workspaceRevision": str(symbol["workspaceRevision"]),
            "symbolName": str(symbol["symbolName"]),
            "symbolKind": str(symbol["symbolKind"]),
            "provider": provider,
            "producerRevision": str(symbol["producerRevision"]),
            "sourceRevision": symbol_source_revision,
            "contentSha256": sha256(raw_content).hexdigest(),
            "byteStart": start,
            "byteEnd": end,
            "spanEnvelopeStatus": "CALLER_REFERENCE_AND_CHUNK_SPAN_MATCHED",
            "symbolRegistryReadback": "NOT_PERFORMED",
        })
    return normalized


def build_auxiliary_symbol_reranker_features_v1(
    query: str,
    record: Mapping[str, Any],
    lexical_score: float,
) -> dict[str, Any]:
    """Build a masked auxiliary block; never changes the existing 13D scorer ABI."""
    try:
        score = float(lexical_score)
    except (TypeError, ValueError, OverflowError) as exc:
        raise ValueError("AUXILIARY_RERANKER_INPUT_INVALID") from exc
    if isinstance(lexical_score, bool) or not math.isfinite(score) or not 0.0 <= score <= 1.0:
        raise ValueError("AUXILIARY_RERANKER_INPUT_INVALID")
    if not isinstance(query, str) or not isinstance(record.get("content"), str):
        raise ValueError("AUXILIARY_RERANKER_INPUT_INVALID")
    evidence = _validate_symbol_evidence_spans_v1(record, str(record["content"]).encode("utf-8", errors="strict"))
    query_terms = set(re.findall(r"[a-z0-9_$]+", query.casefold()))
    query_identifiers = {
        token.casefold()
        for token in re.findall(r"[A-Za-z_$][A-Za-z0-9_$]*(?:\.[A-Za-z_$][A-Za-z0-9_$]*)*", query)
    }
    symbol_terms = {
        term
        for item in evidence
        for term in re.findall(r"[a-z0-9_$]+", item["symbolName"].casefold())
    }
    structural_available = bool(evidence)
    ast_overlap = len(query_terms & symbol_terms) / max(1, len(query_terms)) if structural_available else None
    lsp_available = any(item["provider"] == "LSP" for item in evidence)
    lsp_hit = float(any(item["provider"] == "LSP" and item["symbolName"].casefold() in query_identifiers for item in evidence)) if lsp_available else None
    cst_available = any(item["provider"] == "TREE_SITTER_CST" for item in evidence)
    return {
        "schema": "atlas.auxiliary-symbol-reranker-features.v1",
        "featureNames": ["byteNgramScore", "astSymbolQueryOverlap", "cstSymbolAvailable", "lspExactSymbolHit"],
        "values": [score, ast_overlap, float(cst_available) if cst_available else None, lsp_hit],
        "availabilityMask": [1, int(structural_available), int(cst_available), int(lsp_available)],
        "symbolVersionIds": sorted({item["symbolVersionId"] for item in evidence}),
        "canonicalAuthority": False,
        "scorerAbi": "AUXILIARY_NOT_13D",
    }


def _validate_source_bound_bundle_records_v1(
    records: Sequence[Mapping[str, Any]],
    *,
    workspace_revision: str,
    obo_terms: Mapping[str, OboTermV1],
) -> list[dict[str, Any]]:
    if not re.fullmatch(r"sha256:[a-f0-9]{64}", workspace_revision):
        raise ValueError("WORKSPACE_REVISION_INVALID")
    normalized: list[dict[str, Any]] = []
    for index, record in enumerate(records):
        required = (
            "id", "packetKey", "sourceRef", "sourceRevision", "workspaceRevision",
            "contentSha256", "feature_id", "feature_label", "feature_label_revision", "taxonomy_revision",
            "domain_class", "obo_id", "content", "vector_768", "representation_id", "model_revision",
            "embeddingInputSha256", "embeddingReceiptSha256",
        )
        missing = [name for name in required if record.get(name) is None or str(record.get(name)).strip() == ""]
        if missing:
            raise ValueError(f"BUNDLE_RECORD_FIELDS_MISSING:{index}:" + ",".join(missing))
        if not re.fullmatch(r"sha256:[a-f0-9]{64}", str(record["sourceRevision"])):
            raise ValueError(f"SOURCE_REVISION_INVALID:{index}")
        if str(record["representation_id"]) != "semantic_768_eg2_trt_rtx_v1":
            raise ValueError(f"EG2_REPRESENTATION_MISMATCH:{index}")
        if not re.fullmatch(r"(?:sha256:)?[a-f0-9]{64}", str(record["model_revision"])):
            raise ValueError(f"EG2_MODEL_REVISION_INVALID:{index}")
        if not re.fullmatch(r"(?:sha256:)?[a-f0-9]{64}", str(record["taxonomy_revision"])):
            raise ValueError(f"TAXONOMY_REVISION_INVALID:{index}")
        for digest_field in ("embeddingInputSha256", "embeddingReceiptSha256"):
            if not re.fullmatch(r"(?:sha256:)?[a-f0-9]{64}", str(record[digest_field])):
                raise ValueError(f"{digest_field.upper()}_INVALID:{index}")
        if str(record["workspaceRevision"]) != workspace_revision:
            raise ValueError(f"WORKSPACE_REVISION_MISMATCH:{index}")
        if not isinstance(record["content"], str):
            raise ValueError(f"CONTENT_MUST_BE_TEXT:{index}")
        content = record["content"]
        content_digest = sha256(content.encode("utf-8", errors="strict")).hexdigest()
        if str(record["contentSha256"]).removeprefix("sha256:") != content_digest:
            raise ValueError(f"CONTENT_DIGEST_MISMATCH:{index}")
        _validate_symbol_evidence_spans_v1(record, content.encode("utf-8", errors="strict"))
        if str(record["obo_id"]) not in obo_terms:
            raise ValueError(f"OBO_TERM_UNRESOLVED:{index}:{record['obo_id']}")
        if not math.isfinite(float(record.get("confidence", float("nan")))) or not 0.0 <= float(record["confidence"]) <= 1.0:
            raise ValueError(f"CONFIDENCE_EVIDENCE_REQUIRED:{index}")
        vector = np.asarray(record["vector_768"], dtype=np.float32)
        if vector.shape != (768,) or not np.isfinite(vector).all():
            raise ValueError(f"EG2_VECTOR_INVALID:{index}")
        row = dict(record)
        row["relative_path"] = str(record["sourceRef"])
        row["vector_768"] = vector
        normalized.append(row)
    representations = {str(row["representation_id"]) for row in normalized}
    model_revisions = {str(row["model_revision"]) for row in normalized}
    if len(representations) != 1 or len(model_revisions) != 1:
        raise ValueError("EG2_BATCH_REPRESENTATION_OR_MODEL_REVISION_MIXED")
    return normalized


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
        properties = {
            "sourceRef": str(n.get("sourceRef") or n.get("relative_path") or ""),
            "domainClass": str(n.get("domain_class") or "governance"),
            "oboTerms": list(n.get("obo_terms") or []),
            "fsmTier": str(n.get("fsm_tier") or "WARM"),
        }
        for field in (
            "candidateOrdinal", "sourceRevision", "workspaceRevision", "contentSha256",
            "embeddingInputSha256", "embeddingReceiptSha256", "representationId", "modelRevision",
            "featureId", "featureLabel", "featureLabelRevision", "taxonomyRevision",
            "symbolVersionIds", "auxiliaryRankerFeatures",
        ):
            if field in n:
                properties[field] = n[field]
        if "coords4d" in n:
            properties["coords4d"] = n["coords4d"]
        features.append({
            "type": "Feature",
            "id": str(n["id"]),
            "geometry": {"type": "Point", "coordinates": [float(coords[0]), float(coords[1])]},
            "properties": properties,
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
    """Build a source-bound, proposal-only EG2/lexical/topology/ACE packet preview."""
    if not records:
        raise ValueError("RECORDS_REQUIRED")
    records = _validate_source_bound_bundle_records_v1(
        records,
        workspace_revision=workspace_revision,
        obo_terms=obo_terms,
    )
    vecs_768 = np.stack([np.asarray(r["vector_768"], dtype=np.float32) for r in records], axis=0)
    mrl_views = slice_and_normalize_mrl_all_v1(vecs_768)
    mrl_bytea = {dim: pack_vectors_bytea_v1(mat, use_fp16=(dim != 768)) for dim, mat in mrl_views.items()}

    latent_views = {ldim: project_to_latent_space_v1(vecs_768, ldim) for ldim in LATENT_DIMS_V1}
    latent_bytea = {ldim: pack_vectors_bytea_v1(mat, use_fp16=True) for ldim, mat in latent_views.items()}

    aqfb_cold = encode_aqfb_isoquant4_packet_v1(mrl_views[128], variant="isoquant_fast", lod_tier=2)
    linked_packet = build_feature_label_linked_tuple_packet_v1(
        [
            {
                "feature_label": r["feature_label"],
                "domain_class": r["domain_class"],
                "obo_id": r["obo_id"],
                "confidence": float(r["confidence"]),
            }
            for r in records
        ],
        task_id=task_id,
        workspace_revision=workspace_revision,
    )

    byte_ngram = score_byte_ngrams_csr_torch_v1([str(r["content"]) for r in records], query_text)
    lexical_feature_evidence = [
        evidence
        for record in records
        for evidence in build_source_scoped_lexical_ngram_feature_evidence_v1(record)
    ]
    symbol_reranker_features = [
        build_auxiliary_symbol_reranker_features_v1(query_text, record, float(byte_ngram["scores"][i]))
        for i, record in enumerate(records)
    ]
    symbol_evidence_rows = [
        symbol
        for record in records
        for symbol in _validate_symbol_evidence_spans_v1(record, str(record["content"]).encode("utf-8", errors="strict"))
    ]
    rerank_inputs = [
        {
            "id": str(r["id"]),
            "relative_path": str(r["sourceRef"]),
            "content": str(r["content"]),
            "cosine": float(byte_ngram["scores"][i]),
            "domain_class": r["domain_class"],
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

    unknown_calib = {
        "schema": "atlas.unknown-threshold-calibration.v1",
        "status": "DISABLED_REVIEWED_CALIBRATION_RECEIPT_REQUIRED",
        "canonicalAuthority": False,
    }
    mlp_res = {
        "schema": "atlas.adaptive-mlp-training-status.v1",
        "status": "DISABLED_REVIEWED_LABELS_AND_TRAINING_ADMISSION_REQUIRED",
        "trainingPerformed": False,
        "canonicalAuthority": False,
    }

    topology = run_som_4d_topology_pass_v1(
        vecs_768,
        k=min(16, len(records)),
        grid_rows=20,
        grid_columns=20,
        som_epochs=5,
    )
    topology_by_ordinal = {int(row["ordinal"]): row for row in topology["topology4d"]}
    lexical_evidence_by_packet: dict[str, list[dict[str, Any]]] = {}
    for evidence in lexical_feature_evidence:
        lexical_evidence_by_packet.setdefault(str(evidence["packetKey"]), []).append(evidence)
    gpjson = build_gpjson_graphrag_projection_v1(
        [
            {
                "id": str(r["packetKey"]),
                "sourceRef": str(r["sourceRef"]),
                "coords2d": [
                    float(topology_by_ordinal[i]["coord4d"][0]),
                    float(topology_by_ordinal[i]["coord4d"][1]),
                ],
                "coords4d": topology_by_ordinal[i]["coord4d"],
                "sourceRevision": str(r["sourceRevision"]),
                "workspaceRevision": str(r["workspaceRevision"]),
                "contentSha256": str(r["contentSha256"]),
                "embeddingInputSha256": str(r["embeddingInputSha256"]),
                "embeddingReceiptSha256": str(r["embeddingReceiptSha256"]),
                "representationId": str(r["representation_id"]),
                "modelRevision": str(r["model_revision"]),
                "candidateOrdinal": i,
                "featureId": str(r["feature_id"]),
                "featureLabel": str(r["feature_label"]),
                "featureLabelRevision": str(r["feature_label_revision"]),
                "taxonomyRevision": str(r["taxonomy_revision"]),
                "symbolVersionIds": symbol_reranker_features[i]["symbolVersionIds"],
                "domain_class": r["domain_class"],
                "obo_terms": ranked_by_id[str(r["id"])]["matchedTermIds"],
                "fsm_tier": "PROPOSAL_ONLY",
            }
            for i, r in enumerate(records)
        ],
        edges=[(a, b, "DEPENDS_ON") for a, b in dag_edges],
    )

    grpc_points = [
        {
            "chunk_id": str(r["id"]),
            "packet_key": str(r["packetKey"]),
            "source_ref": str(r["sourceRef"]),
            "source_revision": str(r["sourceRevision"]),
            "workspace_revision": str(r["workspaceRevision"]),
            "content_sha256": str(r["contentSha256"]),
            "feature_id": str(r["feature_id"]),
            "feature_label": str(r["feature_label"]),
            "feature_label_revision": str(r["feature_label_revision"]),
            "taxonomy_revision": str(r["taxonomy_revision"]),
            "representation_id": str(r["representation_id"]),
            "model_revision": str(r["model_revision"]),
            "embedding_input_sha256": str(r["embeddingInputSha256"]),
            "embedding_receipt_sha256": str(r["embeddingReceiptSha256"]),
            "eg2_256": mrl_views[256][i].tolist(),
            "eg2_768": mrl_views[768][i].tolist(),
            "bm25_code_buckets": sorted(_byte_ngram_buckets(str(r["content"]), 3, 5, 2048).keys()),
            "topology4d": topology_by_ordinal[i]["coord4d"],
            "symbol_version_ids": symbol_reranker_features[i]["symbolVersionIds"],
            "auxiliary_ranker_features": symbol_reranker_features[i],
            "status": "PROPOSAL_ONLY",
        }
        for i, r in enumerate(records)
    ]

    ace_packet_proposal = {
        "schema": "atlas.ace-ngram-topology-candidate-packet.v1",
        "taskId": task_id,
        "workspaceRevision": workspace_revision,
        "candidateCount": len(records),
        "candidates": [
            {
                "candidateOrdinal": i,
                "candidateId": str(r["id"]),
                "packetKey": str(r["packetKey"]),
                "sourceRef": str(r["sourceRef"]),
                "sourceRevision": str(r["sourceRevision"]),
                "contentSha256": str(r["contentSha256"]),
                "featureId": str(r["feature_id"]),
                "featureLabel": str(r["feature_label"]),
                "featureLabelRevision": str(r["feature_label_revision"]),
                "taxonomyRevision": str(r["taxonomy_revision"]),
                "representationId": str(r["representation_id"]),
                "modelRevision": str(r["model_revision"]),
                "embeddingInputSha256": str(r["embeddingInputSha256"]),
                "embeddingReceiptSha256": str(r["embeddingReceiptSha256"]),
                "ontologyConceptId": str(r["obo_id"]),
                "symbolVersionIds": symbol_reranker_features[i]["symbolVersionIds"],
                "auxiliaryRankerFeatures": symbol_reranker_features[i],
                "lexicalEvidenceRefs": [
                    *lexical_evidence_by_packet.get(str(r["packetKey"]), [])
                ],
                "topology4d": topology_by_ordinal[i]["coord4d"],
                "topologyStatus": "PROPOSAL_ONLY",
            }
            for i, r in enumerate(records)
        ],
        "canonicalAuthority": False,
        "writesPerformed": False,
    }

    return {
        "schema": "atlas.eg2-obo-byte-ngram-8k-upsert-bundle.v1",
        "mrlByteaLengths": {dim: len(blob) for dim, blob in mrl_bytea.items()},
        "mrlBytea": mrl_bytea,
        "latentByteaLengths": {dim: len(blob) for dim, blob in latent_bytea.items()},
        "latentBytea": latent_bytea,
        "aqfbColdPacketSha256": aqfb_cold["packetSha256"],
        "aqfbColdBytes": aqfb_cold["packetBytes"],
        "sourceScopedLexicalNgramFeatureEvidence": lexical_feature_evidence,
        "sourceScopedSymbolEvidence": symbol_evidence_rows,
        "auxiliarySymbolRerankerFeatures": symbol_reranker_features,
        "symbolRerankerIntegration": {
            "featureBlockEmitted": True,
            "canonical13dConsumed": False,
            "existingRecommendationOrderChanged": False,
            "status": "PROPOSAL_FEATURES_ONLY",
        },
        "topology4d": topology,
        "topologyOrdinalMap": [
            {
                "candidateOrdinal": i,
                "candidateId": str(r["id"]),
                "packetKey": str(r["packetKey"]),
                "sourceRef": str(r["sourceRef"]),
                "sourceRevision": str(r["sourceRevision"]),
                "workspaceRevision": str(r["workspaceRevision"]),
                "contentSha256": str(r["contentSha256"]),
            }
            for i, r in enumerate(records)
        ],
        "acePacketProposal": ace_packet_proposal,
        "linkedFeaturePacket": linked_packet,
        "byteNgramDevice": byte_ngram["device"],
        "rankedRecommendations": ranked,
        "context8kManifest": context_8k,
        "dspyPrompt": dspy_prompt,
        "unknownThresholdCalibration": unknown_calib,
        "adaptiveMlpBackprop": mlp_res,
        "computeQualification": {
            "lexicalScoring": "TORCH_CPU_EXECUTED" if byte_ngram["device"] == "cpu" else "TORCH_CUDA_EXECUTED",
            "topology": "EXISTING_CPU_KMEANS_EMEANS_SOM_OWNER_EXECUTED",
            "cudfNgrams": "NOT_EXECUTED",
            "cuvsCagra": "NOT_EXECUTED",
            "polarsGpu": "NOT_EXECUTED",
            "rtxLeaseExecution": "NOT_REQUESTED",
            "qualificationNote": "CPU fixture and proposal generation do not qualify a GPU projection or admitted corpus",
        },
        "gpjsonGraphrag": gpjson,
        "grpcUpsertPoints": grpc_points,
        "canonicalAuthority": False,
        "writesPerformed": False,
    }
