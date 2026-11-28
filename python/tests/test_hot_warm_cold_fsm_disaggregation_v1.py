from __future__ import annotations

import numpy as np
import torch

from python.atlas_graph_runtime.hot_warm_cold_fsm_disaggregation_v1 import (
    AdaptiveRelevanceMlpV1,
    OaKernelFsmControllerV1,
    adaptive_backprop_step_v1,
    classify_hot_warm_cold_tier_v1,
    dequeue_recommendations_to_nibble_hashmap_v1,
    select_active_compressed_partitions_by_hmm_v1,
    synthesize_centroids_and_disaggregate_v1,
)


def test_hot_warm_cold_tiering_and_adaptive_mlp_backprop() -> None:
    assert classify_hot_warm_cold_tier_v1(query_count=12, relevance_score=0.82, cache_hits=9) == "HOT"
    assert classify_hot_warm_cold_tier_v1(query_count=3, relevance_score=0.45, cache_hits=1) == "WARM"
    assert classify_hot_warm_cold_tier_v1(query_count=0, relevance_score=0.10, cache_hits=0) == "COLD"

    model = AdaptiveRelevanceMlpV1(input_dim=5, hidden_dim=16, seed=7)
    opt = torch.optim.AdamW(model.parameters(), lr=1e-2)
    feats = np.array(
        [
            [0.9, 0.8, 0.9, 0.7, 1.0],
            [0.1, 0.0, 0.2, 0.0, 0.0],
            [0.8, 0.7, 0.85, 0.6, 1.0],
            [0.2, 0.1, 0.15, 0.1, 0.0],
        ],
        dtype=np.float32,
    )
    targets = np.array([1.0, 0.0, 1.0, 0.0], dtype=np.float32)
    step = adaptive_backprop_step_v1(model, opt, feats, targets)
    assert np.isfinite(step["loss"])
    assert step["canonicalAuthority"] is False


def test_oakernel_fsm_nibble_dequeue_and_centroid_disaggregation() -> None:
    fsm = OaKernelFsmControllerV1(
        feature_label="feature_label:retrieval_fusion",
        workspace_revision="sha256:" + "a" * 64,
        representation_id="eg2_768",
        manifest_sha256="sha256:" + "b" * 64,
    )
    swap1 = fsm.swap("WARM_PREFETCH", transport="fastapi", tier="WARM")
    swap2 = fsm.swap("HOT_RESIDENT", transport="grpc", tier="HOT")
    assert swap1["toState"] == "WARM_PREFETCH"
    assert swap2["toState"] == "HOT_RESIDENT"
    assert swap2["kvCachePersisted"] is False
    assert swap2["hiddenThoughtsPersisted"] is False
    assert swap2["rawTensorPersisted"] is False

    dequeued = dequeue_recommendations_to_nibble_hashmap_v1(
        [
            {"id": "c1", "score": 0.92, "query_count": 15, "cache_hits": 10, "tokens": ["SearchRuntime", "rrf"]},
            {"id": "c2", "score": 0.50, "query_count": 3, "cache_hits": 2, "tokens": ["rrf", "pgvector"]},
        ],
        feature_label="feature_label:retrieval_fusion",
        workspace_revision="sha256:" + "a" * 64,
    )
    assert dequeued["nibbleCount"] == 2
    assert len(dequeued["sha256Hashmap"]) == 2
    assert dequeued["tokenRemap"]["rrf"] == 1
    assert dequeued["valkeyKey"].startswith("ace:residency:v1:feature_label:retrieval_fusion:")

    rng = np.random.default_rng(5)
    vecs = rng.normal(size=(6, 32)).astype(np.float32)
    disagg = synthesize_centroids_and_disaggregate_v1(
        vecs,
        ["HOT", "HOT", "WARM", "WARM", "COLD", "COLD"],
        shard_rows=4,
    )
    assert set(disagg["centroidsByTier"].keys()) == {"HOT", "WARM", "COLD"}
    assert disagg["shardCount"] == 2
    assert disagg["canonicalAuthority"] is False

    plan = select_active_compressed_partitions_by_hmm_v1(
        [
            {"partitionId": "p-hot", "hmmState": "HOT_RESIDENT", "relevance": 0.9, "packedBytes": 1024, "representationId": "eg2_768"},
            {"partitionId": "p-rerank", "hmmState": "RERANK_EXPAND", "relevance": 0.8, "packedBytes": 1024, "representationId": "eg2_768"},
            {"partitionId": "p-cold", "hmmState": "COLD_IDLE", "relevance": 0.1, "packedBytes": 512, "representationId": "eg2_768"},
            {"partitionId": "p-huge", "hmmState": "HOT_RESIDENT", "relevance": 0.7, "packedBytes": 4096, "representationId": "eg2_768"},
        ],
        hmm_state="HOT_RESIDENT",
        memory_budget_bytes=2048,
    )
    assert [p["partitionId"] for p in plan["loadedPartitions"]] == ["p-hot", "p-rerank"]
    assert plan["usedBytes"] == 2048
    assert "p-cold" in plan["skippedPartitionIds"]
    assert "p-huge" in plan["skippedPartitionIds"]
