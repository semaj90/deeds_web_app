from __future__ import annotations

import numpy as np

from atlas_graph_runtime.shortlist_rescore_paginate_v1 import (
    build_inverted_kv_index_v1,
    evaluate_graded_qrels_v1,
    fuse_rrf_two_lanes_v1,
    mrl256_int8_shortlist_rescore_v1,
    paginate_rescored_shortlist_v1,
    quantize_prefix_256_int8_v1,
)


def test_shortlist_rescore_and_pagination_have_no_duplicates_or_skips():
    rng = np.random.default_rng(42)
    vecs = rng.normal(size=(120, 768)).astype(np.float32)
    ids = [f"chunk:{i:04d}" for i in range(120)]
    codes, scales = quantize_prefix_256_int8_v1(vecs)

    # Query equals vector #7 so exact 768-d rescore must put chunk:0007 at rank 1.
    rescored = mrl256_int8_shortlist_rescore_v1(
        vecs[7], ids, codes, scales, vecs, shortlist_k=50
    )
    assert rescored[0]["chunkId"] == "chunk:0007"
    assert rescored[0]["rank"] == 1
    assert float(rescored[0]["exact768Score"]) > 0.9999

    p1 = paginate_rescored_shortlist_v1(rescored, offset=0, page_size=20)
    p2 = paginate_rescored_shortlist_v1(rescored, offset=p1["nextOffset"], page_size=20)
    p3 = paginate_rescored_shortlist_v1(rescored, offset=p2["nextOffset"], page_size=20)
    all_seen = [r["chunkId"] for page in (p1, p2, p3) for r in page["items"]]
    assert len(all_seen) == 50
    assert len(set(all_seen)) == 50
    assert p3["nextOffset"] is None
    assert p3["hasMore"] is False


def test_inverted_kv_rrf_and_graded_qrels_evaluation():
    inv = build_inverted_kv_index_v1([
        {"kv_key": "bm25", "chunk_id": "c1", "bm42_weight": 2.0},
        {"kv_key": "bm25", "chunk_id": "c2", "bm42_weight": 1.2},
        {"kv_key": "BM25", "chunk_id": "c1", "bm42_weight": 1.5},
    ])
    assert inv["bm25"] == [("c1", 2.0), ("c2", 1.2)]

    # Duplicate inside one lane must only count once.
    fused = fuse_rrf_two_lanes_v1(["c2", "c2", "c1"], ["c1", "c3"], k=60, top_k=3)
    assert fused[0]["chunkId"] == "c1"

    metrics = evaluate_graded_qrels_v1(
        ["c1", "c2", "c3"],
        {"c1": 3, "c2": 2, "c3": 0, "c4": 1},
        k=3,
        min_relevant_grade=2,
    )
    # Both grade 3 (exact) and grade 2 (highly_relevant) count as relevant hits;
    # NDCG@3 penalizes placing c3 (grade 0) instead of c4 (grade 1) at rank 3.
    assert metrics["recallAtK"] == 1.0
    assert metrics["ndcgAtK"] < 1.0
    assert metrics["relevantHits"] == 2.0

    ideal = evaluate_graded_qrels_v1(
        ["c1", "c2", "c4"],
        {"c1": 3, "c2": 2, "c3": 0, "c4": 1},
        k=3,
        min_relevant_grade=2,
    )
    assert ideal["ndcgAtK"] == 1.0


def test_quantization_edge_cases_deterministic_replay_and_pagination_bounds():
    rng = np.random.default_rng(7)
    vecs = rng.normal(size=(45, 768)).astype(np.float32)
    # Include a zero vector and an exact opposite vector to verify finite scores.
    vecs[0] = 0.0
    vecs[1] = -vecs[2]
    ids = [f"c:{i:03d}" for i in range(45)]
    codes, scales = quantize_prefix_256_int8_v1(vecs)
    assert np.isfinite(codes).all()
    assert np.isfinite(scales).all()

    run_a = mrl256_int8_shortlist_rescore_v1(vecs[2], ids, codes, scales, vecs, shortlist_k=45)
    run_b = mrl256_int8_shortlist_rescore_v1(vecs[2], ids, codes, scales, vecs, shortlist_k=45)
    assert run_a == run_b
    assert run_a[0]["chunkId"] == "c:002"
    assert float(run_a[-1]["exact768Score"]) < -0.99

    # Pagination across full 45 items at page_size=10 yields 0 duplicates and 0 skips.
    collected = []
    offset = 0
    while True:
        page = paginate_rescored_shortlist_v1(run_a, offset=offset, page_size=10)
        collected.extend(r["chunkId"] for r in page["items"])
        if not page["hasMore"]:
            assert page["nextOffset"] is None
            break
        offset = page["nextOffset"]
    assert len(collected) == 45
    assert set(collected) == set(ids)

    past_end = paginate_rescored_shortlist_v1(run_a, offset=100, page_size=10)
    assert past_end["items"] == []
    assert past_end["hasMore"] is False
    assert past_end["nextOffset"] is None
