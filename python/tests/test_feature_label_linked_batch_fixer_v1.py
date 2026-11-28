from __future__ import annotations

import numpy as np

from python.atlas_graph_runtime.feature_label_linked_batch_fixer_v1 import (
    build_feature_label_linked_tuple_packet_v1,
    plan_batch_agentic_error_fix_kmeans_v1,
)


def test_feature_label_linked_tuple_packet_and_kmeans_progress_plan() -> None:
    pkt = build_feature_label_linked_tuple_packet_v1(
        [
            {"feature_label": "masked_cosine_topk", "domain_class": "retrieval", "obo_id": "ATLASDOM:retrieval", "confidence": 0.95},
            {"feature_label": "slerp_geodesic", "domain_class": "gpu_compute", "obo_id": "ATLASPLAT:cuda", "confidence": 0.88},
            {"feature_label": "rrf_fusion", "domain_class": "retrieval", "obo_id": "ATLASDOM:retrieval", "confidence": 0.91},
        ],
        task_id="task-fix-1",
        workspace_revision="sha256:" + "a" * 64,
    )
    assert pkt["kvCount"] == 3
    assert pkt["headByDomain"]["retrieval"] == 2
    assert pkt["nextIdx"][2] == 0  # linked list 2 -> 0
    assert pkt["linkedTensorShape"] == [3, 3]
    assert pkt["arpcSha256"].startswith("sha256:")
    assert pkt["canonicalAuthority"] is False

    rng = np.random.default_rng(7)
    vecs = rng.normal(size=(4, 16)).astype(np.float32)
    q = vecs[0].copy()
    records = [
        {"id": "f0", "source_ref": "a.ts", "feature_label": "rrf"},
        {"id": "f1", "source_ref": "b.ts", "feature_label": "rrf"},
        {"id": "f2", "source_ref": "c.py", "feature_label": "cuda"},
        {"id": "f3", "source_ref": "d.py", "feature_label": "cuda"},
    ]
    plan = plan_batch_agentic_error_fix_kmeans_v1(
        task_id="task-fix-1",
        file_records=records,
        file_vectors=vecs,
        query_vector=q,
        completed_file_ids=["f0", "f2"],
        k_clusters=2,
    )
    assert plan["overallProgressPct"] == 50.0
    assert plan["rankedGroups"][0]["files"][0]["id"] == "f0"
    assert plan["canonicalAuthority"] is False
    assert plan["writesPerformed"] is False
