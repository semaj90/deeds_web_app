from __future__ import annotations

from pathlib import Path
import json
import tempfile

import pytest

import numpy as np

from atlas_graph_runtime.mcts_grpo_array_queue_v1 import (
    BoundedLinkedQueueV1,
    apply_topology_projection_basis_v1,
    build_feature_and_topology_arrays_v1,
    fit_topology_projection_basis_v1,
    load_grpo_pairs_jsonl,
    run_mcts_grpo_rollout_v1,
)

REPO_ROOT = Path(__file__).resolve().parents[2]


def test_bounded_linked_queue_o1_touch_and_eviction():
    q = BoundedLinkedQueueV1(max_items=2, max_bytes=128)
    assert q.push_or_touch("a", 1, byte_size=32) == []
    assert q.push_or_touch("b", 2, byte_size=32) == []
    # Touch 'a' so 'b' becomes oldest
    assert q.push_or_touch("a", 10, byte_size=32) == []
    assert q.keys_in_order() == ["b", "a"]
    # Adding 'c' evicts 'b'
    evicted = q.push_or_touch("c", 3, byte_size=32)
    assert evicted == ["b"]
    assert q.keys_in_order() == ["a", "c"]
    assert q.pop_front() == ("a", 10)


def test_feature_and_4d_topology_arrays_are_contiguous_float32():
    rows = [[0.1, 0.2, 0.3, 0.4, 0.5], [0.9, 0.8, 0.7, 0.6, 0.5], [0.4, 0.5, 0.6, 0.7, 0.8]]
    out = build_feature_and_topology_arrays_v1(rows, prefer_cuml_umap=True)
    assert out["featureArray"].dtype == np.float32
    assert out["featureArray"].flags["C_CONTIGUOUS"]
    assert out["topologyShape"] == [3, 4]
    assert out["derivedMetadataOnly"] is True
    assert out["canonicalAuthority"] is False
    assert out["coordinateFrame"] == "BATCH_LOCAL"
    assert out["comparableAcrossBatches"] is False
    assert out["projectionBasisRevision"] is None


def test_frozen_pca4_basis_is_stable_across_4096_wide_batches():
    rows = np.zeros((8, 4096), dtype=np.float32)
    rows[:, :8] = np.array([
        [1, 0, 0, 0, 0, 0, 0, 0],
        [0, 1, 0, 0, 0, 0, 0, 0],
        [0, 0, 1, 0, 0, 0, 0, 0],
        [0, 0, 0, 1, 0, 0, 0, 0],
        [0, 0, 0, 0, 1, 0, 0, 0],
        [0, 0, 0, 0, 0, 1, 0, 0],
        [0, 0, 0, 0, 0, 0, 1, 0],
        [0, 0, 0, 0, 0, 0, 0, 1],
    ], dtype=np.float32)
    basis = fit_topology_projection_basis_v1(
        rows,
        feature_schema_revision="test-hidden-feature-v1",
        training_manifest_sha256="sha256:" + "a" * 64,
    )

    all_at_once, revision = apply_topology_projection_basis_v1(rows, basis)
    first, first_revision = apply_topology_projection_basis_v1(rows[:3], basis)
    second, second_revision = apply_topology_projection_basis_v1(rows[3:], basis)
    assert all_at_once.shape == (8, 4)
    assert np.array_equal(all_at_once, np.vstack([first, second]))
    assert revision == first_revision == second_revision == basis["basisRevision"]

    built = build_feature_and_topology_arrays_v1(rows[:2], projection_basis=basis)
    assert built["coordinateFrame"] == "FROZEN_BASIS"
    assert built["comparableAcrossBatches"] is True
    assert built["projectionBasisRevision"] == basis["basisRevision"]
    assert built["pcaProvenance"] == basis["pcaProvenance"]
    assert built["topologyShape"] == [2, 4]
    assert built["writesPerformed"] is False


def test_frozen_pca4_basis_rejects_dimension_or_checksum_drift():
    rows = np.array([[1, 0, 0], [0, 1, 0], [0, 0, 1]], dtype=np.float32)
    basis = fit_topology_projection_basis_v1(
        rows,
        feature_schema_revision="feature-v1",
        training_manifest_sha256="sha256:" + "b" * 64,
    )
    with pytest.raises(ValueError, match="PROJECTION_BASIS_INPUT_DIM_MISMATCH"):
        apply_topology_projection_basis_v1(np.ones((2, 4), dtype=np.float32), basis)
    tampered = {**basis, "components": basis["components"].copy()}
    tampered["components"][0, 0] += 0.125
    with pytest.raises(ValueError, match="PROJECTION_BASIS_CHECKSUM_MISMATCH"):
        apply_topology_projection_basis_v1(rows, tampered)


def test_mcts_rejects_heuristic_doc14_pairs_as_unverified_training_data():
    pairs_path = REPO_ROOT / "docs" / "reports" / "doc14-grpo-pairs-v1.jsonl"
    with pytest.raises(ValueError, match="PREFERENCE_PAIR_NOT_INDEPENDENTLY_VERIFIED"):
        load_grpo_pairs_jsonl(pairs_path)


def test_mcts_accepts_only_verified_preference_pairs_without_promotion():
    pair = {
        "schema": "atlas.verified-preference-pair.v1",
        "chosen": "chunk-a",
        "rejected": "chunk-b",
        "chosenReward": 1.0,
        "rejectedReward": 0.25,
        "rewardSource": "INDEPENDENTLY_VERIFIED",
        "rewardReceiptId": "review-receipt-01",
        "evidenceRefs": ["review://preference/01"],
        "trainingEligible": True,
    }
    with tempfile.TemporaryDirectory() as directory:
        pairs_path = Path(directory) / "pairs.jsonl"
        pairs_path.write_text(json.dumps(pair) + "\n", encoding="utf-8")
        pairs = load_grpo_pairs_jsonl(pairs_path)
    res = run_mcts_grpo_rollout_v1(pairs, max_simulations=24)
    assert res["status"] == "ROLLOUT_COMPLETE"
    assert res["simulations"] == 24
    assert res["schema"] == "atlas.mcts-preference-diagnostic.v1"
    assert len(res["normalizedRewardMargins"]) == len(pairs)
    assert res["rewardSource"] == "INDEPENDENTLY_VERIFIED_INPUT"
    assert res["experimentalLane"] is True
    assert res["promotionAllowed"] is False
    assert res["canonicalAuthority"] is False
    assert res["writesPerformed"] is False
    assert res["trainingRunPerformed"] is False
    assert res["policyUpdated"] is False
