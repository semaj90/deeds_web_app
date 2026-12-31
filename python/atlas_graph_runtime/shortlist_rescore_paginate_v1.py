"""256-d INT8 shortlist -> exact 768-d FP32 rescore, cursor pagination,
inverted KV postings lookup, canonical 2-lane RRF (k=60), and graded QRELS
evaluation (Recall@K with grade>=2 + NDCG@K).

Pure CPU, deterministic, diagnostic only (canonicalAuthority=False).
"""
from __future__ import annotations

import math
from typing import Mapping, Sequence

import numpy as np


def _l2_normalize_rows(x: np.ndarray) -> np.ndarray:
    arr = np.asarray(x, dtype=np.float32)
    norms = np.maximum(np.linalg.norm(arr, axis=1, keepdims=True), 1e-12)
    return (arr / norms).astype(np.float32)


def quantize_prefix_256_int8_v1(vectors_768: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Extract normalized 256-d MRL prefix and quantize per-row to symmetric int8."""
    v = np.asarray(vectors_768, dtype=np.float32)
    if v.ndim != 2 or v.shape[1] != 768:
        raise ValueError("INPUT_MUST_BE_N_X_768")
    prefix = _l2_normalize_rows(v[:, :256])
    scales = (np.maximum(np.abs(prefix).max(axis=1, keepdims=True), 1e-12) / 127.0).astype(np.float32)
    codes = np.clip(np.rint(prefix / scales), -127, 127).astype(np.int8)
    return codes, scales


def mrl256_int8_shortlist_rescore_v1(
    query_768: np.ndarray,
    chunk_ids: Sequence[str],
    codes_256_int8: np.ndarray,
    scales_256: np.ndarray,
    fp32_768: np.ndarray,
    *,
    shortlist_k: int = 100,
) -> list[dict[str, float | str | int]]:
    """Stage-1 256-d INT8 shortlist followed by exact Stage-2 768-d FP32 rescore."""
    n = len(chunk_ids)
    if n == 0:
        return []
    q = np.asarray(query_768, dtype=np.float32).reshape(-1)
    if q.shape[0] != 768:
        raise ValueError("QUERY_MUST_BE_768_D")
    q_norm = q / max(float(np.linalg.norm(q)), 1e-12)
    q_256 = q_norm[:256]
    q_256 = q_256 / max(float(np.linalg.norm(q_256)), 1e-12)

    deq_256 = _l2_normalize_rows(codes_256_int8.astype(np.float32) * scales_256.astype(np.float32))
    coarse_scores = deq_256 @ q_256

    k = max(1, min(int(shortlist_k), n))
    # Deterministic tie-break: (-score, chunk_id)
    order = sorted(range(n), key=lambda i: (-float(coarse_scores[i]), chunk_ids[i]))[:k]

    rescored = []
    for idx in order:
        vec = fp32_768[idx].astype(np.float32)
        vec_norm = vec / max(float(np.linalg.norm(vec)), 1e-12)
        exact = float(np.dot(q_norm, vec_norm))
        rescored.append({
            "chunkId": chunk_ids[idx],
            "coarse256Score": round(float(coarse_scores[idx]), 6),
            "exact768Score": round(exact, 6),
        })
    rescored.sort(key=lambda r: (-float(r["exact768Score"]), str(r["chunkId"])))
    for rank, row in enumerate(rescored, start=1):
        row["rank"] = rank
    return rescored


def paginate_rescored_shortlist_v1(
    rescored: Sequence[Mapping[str, object]],
    *,
    offset: int = 0,
    page_size: int = 20,
) -> dict[str, object]:
    """Deterministic cursor pagination over an already-rescored shortlist."""
    if offset < 0 or page_size < 1:
        raise ValueError("INVALID_PAGINATION")
    total = len(rescored)
    end = min(offset + page_size, total)
    items = list(rescored[offset:end])
    return {
        "items": items,
        "offset": offset,
        "pageSize": page_size,
        "total": total,
        "nextOffset": end if end < total else None,
        "hasMore": end < total,
    }


def build_inverted_kv_index_v1(
    postings: Sequence[Mapping[str, object]],
) -> dict[str, list[tuple[str, float]]]:
    """Build an in-memory inverted dict list: kv_key -> [(chunk_id, weight), ...]."""
    index: dict[str, dict[str, float]] = {}
    for row in postings:
        key = str(row["kv_key"]).lower()
        cid = str(row["chunk_id"])
        weight = float(row.get("bm42_weight", 1.0))
        bucket = index.setdefault(key, {})
        if weight > bucket.get(cid, -1.0):
            bucket[cid] = weight
    return {
        k: sorted(v.items(), key=lambda pair: (-pair[1], pair[0]))
        for k, v in index.items()
    }


def fuse_rrf_two_lanes_v1(
    dense_ids: Sequence[str],
    lexical_ids: Sequence[str],
    *,
    k: int = 60,
    top_k: int = 10,
) -> list[dict[str, float | str | int]]:
    """Canonical 2-lane RRF (one vote per logical lane, deduplicated per lane)."""
    scores: dict[str, float] = {}
    for lane in (dense_ids, lexical_ids):
        seen: set[str] = set()
        rank = 0
        for cid in lane:
            if cid in seen:
                continue
            seen.add(cid)
            rank += 1
            scores[cid] = scores.get(cid, 0.0) + 1.0 / (k + rank)
    ranked = sorted(scores.items(), key=lambda p: (-p[1], p[0]))[:top_k]
    return [
        {"chunkId": cid, "rrfScore": round(score, 8), "rank": i + 1}
        for i, (cid, score) in enumerate(ranked)
    ]


def evaluate_graded_qrels_v1(
    ranked_ids: Sequence[str],
    grades: Mapping[str, int],
    *,
    k: int = 10,
    min_relevant_grade: int = 2,
) -> dict[str, float]:
    """Compute binary Recall@K (grade >= min_relevant_grade) and graded NDCG@K."""
    top = list(ranked_ids[:k])
    relevant_total = sum(1 for g in grades.values() if g >= min_relevant_grade)
    hits = sum(1 for cid in top if grades.get(cid, 0) >= min_relevant_grade)
    recall = (hits / relevant_total) if relevant_total > 0 else 0.0

    def dcg(ids: Sequence[str]) -> float:
        return sum(((2 ** max(0, grades.get(cid, 0))) - 1.0) / math.log2(i + 2) for i, cid in enumerate(ids))

    ideal_grades = sorted((g for g in grades.values() if g > 0), reverse=True)[:k]
    idcg = sum(((2 ** g) - 1.0) / math.log2(i + 2) for i, g in enumerate(ideal_grades))
    ndcg = (dcg(top) / idcg) if idcg > 0 else 0.0

    return {
        "recallAtK": round(recall, 6),
        "ndcgAtK": round(ndcg, 6),
        "relevantHits": float(hits),
        "relevantTotal": float(relevant_total),
    }
