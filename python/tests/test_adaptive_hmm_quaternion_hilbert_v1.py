from __future__ import annotations

import numpy as np

from python.atlas_graph_runtime.adaptive_hmm_quaternion_hilbert_v1 import (
    HmmQueryTransitionModelV1,
    ROTATION_ALGORITHM_IDENTITIES_V1,
    detect_six_state_hmm_repair_v1,
    hamming_range_filter_v1,
    hilbert_4d_encode_v1,
    rotate_4d_quaternions_v1,
    train_pairwise_ranking_mlp_v1,
)


def test_hmm_viterbi_and_adaptive_transition_update() -> None:
    hmm = HmmQueryTransitionModelV1()
    states = hmm.viterbi_decode([0, 1, 2, 2])
    assert len(states) == 4
    assert states[-1] == "HOT_RESIDENT"
    updated = hmm.adaptive_update_transitions([0, 1, 2, 2], lr=0.2)
    assert np.allclose(updated.sum(axis=1), np.ones(4), atol=1e-6)


def test_4d_quaternion_hilbert_and_hamming_helpers() -> None:
    vecs = np.array([[1.0, 2.0, 3.0, 4.0], [-0.5, 0.25, 0.75, -1.0]], dtype=np.float32)
    qL = [0.5, 0.5, 0.5, 0.5]
    qR = [0.70710678, 0.0, 0.70710678, 0.0]
    rot = rotate_4d_quaternions_v1(vecs, qL, qR)
    inv = rotate_4d_quaternions_v1(rot, qL, qR, inverse=True)
    assert np.allclose(np.linalg.norm(rot, axis=1), np.linalg.norm(vecs, axis=1), atol=1e-5)
    assert np.allclose(inv, vecs, atol=1e-5)
    assert len(set(ROTATION_ALGORITHM_IDENTITIES_V1.values())) == 3
    try:
        rotate_4d_quaternions_v1(vecs, [1.0, 0.0, 0.0, 0.0], [0.6, 0.5, 0.5, 0.5])
        raise AssertionError("expected non-unit quaternion rejection")
    except ValueError as exc:
        assert "MUST_BE_UNIT" in str(exc)

    coords = np.array([[0, 0, 0, 0], [0, 0, 0, 1], [15, 15, 15, 15]], dtype=np.uint32)
    h = hilbert_4d_encode_v1(coords, bits=4)
    assert h == [0, 3, 43690]
    assert len(set(h)) == 3

    q = np.array([0xAAAAAAAA, 0x55555555], dtype=np.uint32)
    corpus = np.array(
        [
            [0xAAAAAAAA, 0x55555555],
            [0xAAAAAAAB, 0x55555555],
            [0x00000000, 0x00000000],
        ],
        dtype=np.uint32,
    )
    res = hamming_range_filter_v1(q, corpus, max_dist=2)
    assert res == {"indices": [0, 1], "distances": [0, 1]}


def test_so4_rotation_preserves_metrics_and_separates_signed_embeddings() -> None:
    # The double-cover identifies (qL, qR) with (-qL, -qR) as the same
    # SO(4) rotation. Flipping only one quaternion negates the rotated vector.
    # That orientation convention must not be applied to signed embeddings.
    vectors = np.array(
        [[1.0, 2.0, -1.0, 0.5], [-0.5, 0.25, 0.75, -1.0], [0.2, -0.7, 1.1, 2.0]],
        dtype=np.float32,
    )
    qL = np.array([0.5, 0.5, 0.5, 0.5], dtype=np.float64)
    qR = np.array([np.sqrt(0.5), 0.0, np.sqrt(0.5), 0.0], dtype=np.float64)

    rotated = rotate_4d_quaternions_v1(vectors, qL, qR)
    same_rotation = rotate_4d_quaternions_v1(vectors, -qL, -qR)
    sign_reversed = rotate_4d_quaternions_v1(vectors, -qL, qR)
    assert np.allclose(same_rotation, rotated, atol=1e-6)
    assert np.allclose(sign_reversed, -rotated, atol=1e-6)

    # Orthogonality preserves pairwise dot products and Euclidean distances.
    assert np.allclose(rotated @ rotated.T, vectors @ vectors.T, atol=1e-5)
    original_distances = np.linalg.norm(vectors[:, None, :] - vectors[None, :, :], axis=2)
    rotated_distances = np.linalg.norm(rotated[:, None, :] - rotated[None, :, :], axis=2)
    assert np.allclose(rotated_distances, original_distances, atol=1e-5)

    # Signed embedding direction remains meaningful: antipodes are distinct.
    signed = vectors[0] / np.linalg.norm(vectors[0])
    antipode = -signed
    assert np.isclose(float(np.dot(signed, antipode)), -1.0, atol=1e-6)
    assert not np.allclose(signed, antipode)


def test_six_state_hmm_repair_and_pairwise_ranking_mlp() -> None:
    base = {
        "packet_key": "packet:fixture", "feature_id": "feature:fixture",
        "tree_node_id": "tree:fixture", "source_ref": "src/fixture.py",
        "ast_grep_features": ["function"], "ngrams": ["retrieve"], "concept_ids": ["ATLASDOM:retrieval"],
        "domain_class": "retrieval", "som_cluster": 1, "page_rank_score": 0.8,
        "community_id": 2, "embedding": [0.1], "indexed": True,
    }
    cases = [
        ({**base, "packet_key": None}, "IDENTITY_ERROR", 0),
        ({**base, "feature_id": None}, "IDENTITY_ERROR", 0),
        ({**base, "tree_node_id": None}, "STRUCTURE_ERROR", 1),
        ({**base, "ast_grep_features": None}, "LEXICAL_ERROR", 2),
        ({**base, "ngrams": None}, "LEXICAL_ERROR", 2),
        ({**base, "concept_ids": None}, "SEMANTIC_ERROR", 3),
        ({**base, "page_rank_score": None}, "TOPOLOGY_ERROR", 4),
        ({**base, "embedding": None}, "RETRIEVAL_ERROR", 5),
    ]
    for packet, expected_state, state_index in cases:
        result = detect_six_state_hmm_repair_v1(packet)
        assert result["errorState"] == expected_state
        assert result["stateIndex"] == state_index
        assert result["proposalOnly"] is True
    assert detect_six_state_hmm_repair_v1(base)["status"] == "NO_REPAIR_RECOMMENDED"
    assert detect_six_state_hmm_repair_v1({**base, "page_rank_score": 0.0})["status"] == "NO_REPAIR_RECOMMENDED"

    pos = np.array([[1.0, 0.8, 0.9], [0.9, 0.7, 0.8]], dtype=np.float32)
    neg = np.array([[0.1, 0.2, 0.0], [0.2, 0.1, 0.1]], dtype=np.float32)
    ranker = train_pairwise_ranking_mlp_v1(pos, neg, epochs=25, lr=0.05)
    assert ranker["pairwiseAccuracy"] == 1.0
    assert ranker["weightsSha256"].startswith("sha256:")
    assert ranker["canonicalAuthority"] is False


def test_coord4d_v2_normalization_and_hilbert_hamming_cosine_probe() -> None:
    from python.atlas_graph_runtime.adaptive_hmm_quaternion_hilbert_v1 import (
        hilbert_hamming_cosine_hybrid_probe_v1,
        normalize_coord4d_v2,
    )

    # Reproduces real TOPO4D-FORMULA-01 dynamic range: y_graph in [0, 51014], z_som in [-398, 400]
    raw_coords = np.array([
        [0.95, 51014.0, 400.0, 1.02],
        [0.92, 420.0, 380.0, 0.91],
        [0.50, 0.0, -398.0, 0.49],
        [0.75, 12.0, 0.0, 0.70],
    ], dtype=np.float64)
    norm = normalize_coord4d_v2(raw_coords)
    c2 = norm["coords4dV2"]
    assert norm["schema"] == "atlas.coord4d-normalized.v2"
    assert norm["fixesFormulaId"] == "TOPO4D-FORMULA-01"
    assert float(np.min(c2)) >= 0.0 and float(np.max(c2)) <= 1.0
    # Ensure y_graph no longer dominates L1 distance over x_cosine
    l1_diffs = np.abs(c2[0] - c2[2])
    assert float(l1_diffs[1]) <= 1.0 + 1e-9

    rng = np.random.default_rng(7)
    base = rng.normal(size=(4, 768))
    base[1] = base[0] + 0.05 * rng.normal(size=(768,))
    probe = hilbert_hamming_cosine_hybrid_probe_v1(raw_coords, base, query_index=0, max_hamming_dist=32, top_k=3)
    assert probe["schema"] == "atlas.hilbert-hamming-cosine-probe.v1"
    assert probe["topHits"][0]["index"] == 0
    assert probe["topHits"][1]["index"] == 1
    assert probe["hammingSurvivors"] >= 2
    assert probe["canonicalAuthority"] is False
    assert probe["proposalOnly"] is True
    assert probe["writesPerformed"] is False
