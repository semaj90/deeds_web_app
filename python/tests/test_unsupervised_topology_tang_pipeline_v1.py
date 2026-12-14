import json
import hashlib
from pathlib import Path
import numpy as np
import pytest

from python.atlas_compute.unsupervised_topology_tang_pipeline_v1 import (
    fit_kmeans_and_emeans_v1,
    index_and_rank_openspec_program_v1,
    radix_sort_key_value_pairs_v1,
    run_som_4d_topology_pass_v1,
    summarize_batch_task_completion_v1,
)


def test_kmeans_emeans_som_4d_and_radix_sort_roundtrip():
    rng = np.random.default_rng(7)
    x = rng.normal(size=(40, 32)).astype(np.float32)
    out = run_som_4d_topology_pass_v1(x, k=4, grid_rows=4, grid_columns=4, som_epochs=3)
    assert out["canonical_authority"] is False
    assert out["writes_performed"] is False
    assert out["clustering"]["k"] == 4
    assert out["radixSortBackend"] in {"cpp_pybind11_native", "numpy_lsd_fallback"}
    assert len(out["topology4d"]) == 40
    assert len(out["sortedKeyValuePairs"]) == 40
    keys = [int(p["compositeKeyHex"], 16) for p in out["sortedKeyValuePairs"]]
    assert keys == sorted(keys)
    topology_by_ordinal = {row["ordinal"]: row for row in out["topology4d"]}
    assert any(row["kmeansCluster"] != row["emeansCluster"] for row in out["topology4d"])
    for pair in out["sortedKeyValuePairs"]:
        source = topology_by_ordinal[pair["candidateOrdinal"]]
        expected_key = (
            (source["kmeansCluster"] << 48)
            | (source["somBmuId"] << 32)
            | pair["candidateOrdinal"]
        )
        assert pair["kmeansClusterId"] == source["kmeansCluster"]
        assert pair["somBmuId"] == source["somBmuId"]
        assert int(pair["compositeKeyHex"], 16) == expected_key
    assert all(item["coord4d"][3] is None for item in out["topology4d"])


def test_radix_sort_rejects_duplicate_ordinals_and_out_of_range_som():
    with pytest.raises(ValueError, match="SOM_RADIX_CANDIDATE_ORDINALS_MUST_BE_UNIQUE"):
        radix_sort_key_value_pairs_v1([0, 1], [1, 2], [5, 5])
    with pytest.raises(ValueError, match="SOM_BMU_ID_OUT_OF_RANGE"):
        radix_sort_key_value_pairs_v1([0], [400], [1])


def test_index_and_rank_openspec_program_fixture(tmp_path: Path):
    prog = {
        "workPackages": [
            {"id": "wp-db", "programId": "P1", "owner": "db-owner", "gateState": "READY", "mutationClass": "DB_WRITE", "wave": 1, "taskCount": 5},
            {"id": "wp-ro", "programId": "P1", "owner": "ro-owner", "gateState": "READY", "mutationClass": "READ_ONLY", "wave": 0, "taskCount": 3},
            {"id": "wp-blk", "programId": "P2", "owner": "blk-owner", "gateState": "REVIEW_REQUIRED", "mutationClass": "CODE_ONLY", "wave": 0, "taskCount": 8},
        ]
    }
    p = tmp_path / "prog.json"
    p.write_text(json.dumps(prog), encoding="utf-8")
    res = index_and_rank_openspec_program_v1(p, top_k=2)
    assert res["totalPackages"] == 3
    assert res["readyPackages"] == 2
    assert res["topRankedPackages"][0]["id"] == "wp-ro"
    assert res["featureSnapshotSha256"] is None
    assert res["tangRecommendations"]["status"] == "BLOCKED_NO_QUALIFIED_FEATURE_SNAPSHOT"
    assert res["tangRecommendations"]["recommendations"] == []
    assert "not verified feature labels" in res["tangRecommendations"]["reason"]
    assert res["tangRecommendations"]["writes_performed"] is False
    assert res["tangRecommendations"]["canonical_authority"] is False


def test_summarize_batch_task_completion_enhancer_fixture(tmp_path: Path):
    wb = {
        "summary": {"completedTasks": 12},
        "completionTracking": {
            "completedTotal": 12,
            "newlyCompleted": 2,
            "reopened": 0,
            "byProgram": {
                "P1": {"completed": 9, "open": 1, "total": 10},
                "P2": {"completed": 3, "open": 7, "total": 10},
            },
        },
    }
    prog = {
        "workPackages": [
            {"id": "wp-1", "programId": "P1", "owner": "o1", "gateState": "READY", "mutationClass": "READ_ONLY", "wave": 0, "taskCount": 2},
            {"id": "wp-2", "programId": "P2", "owner": "o2", "gateState": "READY", "mutationClass": "CODE_ONLY", "wave": 1, "taskCount": 4},
            {"id": "wp-3", "programId": "P2", "owner": "o3", "gateState": "REVIEW_REQUIRED", "mutationClass": "DB_WRITE", "wave": 2, "taskCount": 3},
        ]
    }
    wb_p = tmp_path / "wb.json"
    pr_p = tmp_path / "pr.json"
    wb_p.write_text(json.dumps(wb), encoding="utf-8")
    pr_p.write_text(json.dumps(prog), encoding="utf-8")

    out = summarize_batch_task_completion_v1(wb_p, pr_p, k=2, grid_rows=4, grid_columns=4, top_k=2)
    assert out["canonical_authority"] is False
    assert out["writes_performed"] is False
    assert out["completionTotals"]["completedTotal"] == 12
    assert out["readyBatchCount"] == 2
    assert out["topReadyBatchEnhancers"][0]["id"] == "wp-1"
    assert out["topReadyBatchEnhancers"][0]["programCompletionRatio"] == 0.9
    assert out["topReadyBatchEnhancers"][0]["candidateOrdinal"] == 0
    assert out["topReadyBatchEnhancers"][0]["wave"] == 0
    assert out["topReadyBatchEnhancers"][1]["candidateOrdinal"] == 1
    expected_map = [
        {"candidateOrdinal": i, "workPackageId": row["id"], "programId": row["programId"],
         "owner": row["owner"], "gateState": row["gateState"], "mutationClass": row["mutationClass"], "wave": row["wave"]}
        for i, row in enumerate(prog["workPackages"])
    ]
    expected_map_sha = "sha256:" + hashlib.sha256(
        json.dumps(expected_map, sort_keys=True, separators=(",", ":")).encode("utf-8")
    ).hexdigest()
    assert out["topologySummary"]["candidateOrdinalCount"] == 3
    assert out["topologySummary"]["candidateOrdinalMapChecksum"] == expected_map_sha
    assert out["topologySummary"]["radixSortBackend"] in {"cpp_pybind11_native", "numpy_lsd_fallback"}
    pairs = out["sortedKeyValuePairs"]
    assert len(pairs) == out["topologySummary"]["sortedKeyValuePairCount"] == 3
    assert [int(pair["compositeKeyHex"], 16) for pair in pairs] == sorted(
        int(pair["compositeKeyHex"], 16) for pair in pairs
    )
    assert sorted(pair["candidateOrdinal"] for pair in pairs) == [0, 1, 2]
    assert all(item["coord4d"][3] is None for item in out["topReadyBatchEnhancers"])
    assert out["tangRecommendations"]["status"] == "BLOCKED_NO_QUALIFIED_FEATURE_SNAPSHOT"
