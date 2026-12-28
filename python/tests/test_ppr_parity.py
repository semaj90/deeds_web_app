from __future__ import annotations

import pytest

from atlas_graph_runtime.contracts import GraphExecutionReceipt
from atlas_graph_runtime.networkx_executor import run_personalized_pagerank
from atlas_graph_runtime.pagerank_parity import pagerank_scores_checksum
from atlas_graph_runtime.ppr_parity import (
    build_ppr_execution_identity_v1,
    compare_ppr_v1,
    dangling_ordinals,
    normalize_seed_weights,
)
from atlas_graph_runtime.contracts import upgrade_graph_execution_receipt_v1


def identity(**overrides):
    values = {
        "graph_revision": "graph:fixture:v1",
        "candidate_snapshot_revision": "snapshot:fixture:v1",
        "candidate_ordinal_map_checksum": "sha256:" + "a" * 64,
        "graph_ordinal_map_checksum": "sha256:" + "b" * 64,
        "candidate_ordinals": [0, 1, 2, 3, 4],
        "edge_ordinals": [(0, 1), (1, 2), (2, 0), (0, 3)],
        "seed_weights": {0: 7.0, 2: 3.0},
        "alpha": 0.85,
        "epsilon": 1e-9,
        "max_iterations": 1000,
    }
    values.update(overrides)
    return build_ppr_execution_identity_v1(**values)


def receipt(backend, ident, scores):
    legacy = GraphExecutionReceipt(
        schema="atlas.graph-execution-receipt.v1",
        operation="GRAPH_PPR",
        requested_backend=backend,
        effective_backend=backend,
        graph_revision=ident.graph_revision,
        node_count=len(ident.candidate_ordinals),
        edge_count=len(ident.edge_ordinals),
        status="PROVEN",
    )
    return upgrade_graph_execution_receipt_v1(
        legacy,
        executor_revision=f"{backend}:fixture-v1",
        input_checksum=ident.canonical_input_checksum(),
        output_checksum=pagerank_scores_checksum(scores),
    )


def test_seed_weights_are_normalized_and_ordinals_are_ordered():
    assert normalize_seed_weights({9: 3, 2: 1}) == ((2, 0.25), (9, 0.75))
    assert identity().seed_weights == ((0, 0.7), (2, 0.3))


def test_ppr_identity_binds_graph_map_seed_weights_and_parameters():
    base = identity()
    assert base.canonical_input_checksum() != identity(seed_weights={0: 3, 2: 7}).canonical_input_checksum()
    assert base.canonical_input_checksum() != identity(alpha=0.9).canonical_input_checksum()
    assert base.canonical_input_checksum() != identity(graph_ordinal_map_checksum="sha256:" + "c" * 64).canonical_input_checksum()


def test_ppr_cpu_oracle_conserves_all_candidate_ordinals_and_dangling_nodes():
    ident = identity()
    scores, result = run_personalized_pagerank(identity=ident)
    assert result.status == "PROVEN"
    assert result.effective_backend == "networkx"
    assert set(scores) == set(ident.candidate_ordinals)
    assert abs(sum(scores.values()) - 1.0) < 1e-9
    assert dangling_ordinals(ident) == (3, 4)
    assert scores[3] > 0
    assert scores[4] == 0.0


def test_ppr_parity_receipt_reports_requested_score_rank_and_dangling_metrics():
    ident = identity()
    reference, nx_receipt = run_personalized_pagerank(identity=ident)
    # Perturb within a small score tolerance while preserving the order.
    challenger = {ordinal: score + (1e-10 if ordinal == 0 else 0.0) for ordinal, score in reference.items()}
    challenger_total = sum(challenger.values())
    challenger = {ordinal: score / challenger_total for ordinal, score in challenger.items()}
    cg_receipt = receipt("cugraph", ident, challenger)
    result = compare_ppr_v1(
        identity=ident,
        reference_receipt=nx_receipt,
        challenger_receipt=cg_receipt,
        reference_scores=reference,
        challenger_scores=challenger,
        dangling_ordinals=dangling_ordinals(ident),
        tolerance=1e-6,
        rank_displacement_tolerance=0,
    )
    assert result.status == "PARITY_PROVEN"
    assert result.seed_weights == ident.seed_weights
    assert result.dangling_ordinals == (3, 4)
    assert result.metrics["pearson"] == pytest.approx(1.0)
    assert result.metrics["spearman"] == 1.0
    assert result.metrics["scoreL1"] >= 0
    assert result.metrics["scoreLInf"] <= 1e-6
    assert set(result.metrics["topKOverlap"]) == {"10", "50", "100"}
    assert result.canonical_authority is False
    assert result.retrieval_vote_added is False
    assert result.writes_performed is False


def test_ppr_comparator_rejects_different_seeded_input_checksum():
    ident = identity()
    scores, nx_receipt = run_personalized_pagerank(identity=ident)
    changed = identity(seed_weights={0: 3, 2: 7})
    changed_scores = {o: 1 / len(scores) for o in scores}
    with pytest.raises(ValueError, match="PPR_PARITY_RECEIPT_IDENTITY_MISMATCH"):
        compare_ppr_v1(
            identity=ident,
            reference_receipt=nx_receipt,
            challenger_receipt=receipt("cugraph", changed, changed_scores),
            reference_scores=scores,
            challenger_scores=changed_scores,
            dangling_ordinals=dangling_ordinals(ident),
        )


def test_structural_pagerank_pr01_to_pr10_policy_suite():
    from atlas_graph_runtime.contracts import TypedGraphEdge
    from atlas_graph_runtime.networkx_executor import run_structural_pagerank_v1

    nodes = [0, 1, 2, 3, 4]
    base_edges = [
        TypedGraphEdge(src_ordinal=0, dst_ordinal=1, kind="imports", weight=0.9),
        TypedGraphEdge(src_ordinal=1, dst_ordinal=2, kind="calls", weight=0.8),
        TypedGraphEdge(src_ordinal=2, dst_ordinal=0, kind="depends_on", weight=0.85),
        TypedGraphEdge(src_ordinal=0, dst_ordinal=3, kind="implements", weight=0.75),
        # PR-04: similarity-only edges excluded
        TypedGraphEdge(src_ordinal=3, dst_ordinal=4, kind="semantic_similar", weight=0.99),
        TypedGraphEdge(src_ordinal=4, dst_ordinal=0, kind="bm42_similar", weight=0.99),
        # PR-06: below minimum_confidence=0.65 excluded
        TypedGraphEdge(src_ordinal=1, dst_ordinal=4, kind="references", weight=0.40),
        # PR-10: duplicate relationship deduplicated
        TypedGraphEdge(src_ordinal=0, dst_ordinal=1, kind="imports", weight=0.70),
    ]

    # PR-01, PR-02 (dangling 3), PR-03 (disconnected 4), PR-04, PR-06, PR-10
    res = run_structural_pagerank_v1(
        graph_revision="graph:v1",
        expected_graph_revision="graph:v1",
        node_ordinals=nodes,
        edges=base_edges,
    )
    assert res["graphAddedRetrievalVote"] is False
    assert res["canonicalAuthority"] is False
    assert res["writesPerformed"] is False
    assert res["retainedEdgeCount"] == 4
    assert res["excludedSimilarityEdgeCount"] == 2
    assert res["belowConfidenceEdgeCount"] == 1
    assert abs(sum(res["scores"].values()) - 1.0) < 1e-6
    assert all(v > 0.0 for v in res["scores"].values())

    # PR-07: shuffled input order produces identical scores within tolerance
    res_shuffled = run_structural_pagerank_v1(
        graph_revision="graph:v1",
        expected_graph_revision="graph:v1",
        node_ordinals=list(reversed(nodes)),
        edges=list(reversed(base_edges)),
    )
    for k in nodes:
        assert res["scores"][k] == pytest.approx(res_shuffled["scores"][k], abs=1e-9)

    # PR-05: stale graph revision blocked
    with pytest.raises(ValueError, match="PAGERANK_STALE_GRAPH_REVISION"):
        run_structural_pagerank_v1(
            graph_revision="graph:stale",
            expected_graph_revision="graph:v1",
            node_ordinals=nodes,
            edges=base_edges,
        )

    # PR-08: missing candidate ordinal rejected
    with pytest.raises(ValueError, match="PAGERANK_MISSING_CANDIDATE_ORDINAL"):
        run_structural_pagerank_v1(
            graph_revision="graph:v1",
            expected_graph_revision="graph:v1",
            node_ordinals=nodes,
            edges=[TypedGraphEdge(src_ordinal=0, dst_ordinal=99, kind="imports", weight=0.9)],
        )

    # PR-09: task-seeded PPR concentrates mass near seed
    ppr = run_structural_pagerank_v1(
        graph_revision="graph:v1",
        expected_graph_revision="graph:v1",
        node_ordinals=nodes,
        edges=base_edges,
        seed_weights={3: 1.0},
    )
    assert ppr["scores"][3] > res["scores"][3]


def test_ppr_comparator_rejects_tampered_output_checksum_and_ordinal_mismatch():
    ident = identity()
    reference, nx_receipt = run_personalized_pagerank(identity=ident)
    cg_receipt = receipt("cugraph", ident, reference)
    tampered = dict(reference)
    tampered[0] = reference[0] + 1e-8
    tampered[1] = reference[1] - 1e-8
    with pytest.raises(ValueError, match="PPR_PARITY_OUTPUT_CHECKSUM_MISMATCH"):
        compare_ppr_v1(
            identity=ident,
            reference_receipt=nx_receipt,
            challenger_receipt=cg_receipt,
            reference_scores=reference,
            challenger_scores=tampered,
            dangling_ordinals=dangling_ordinals(ident),
        )
    extra = dict(reference)
    extra[99] = 0.0
    with pytest.raises(ValueError, match="PPR_PARITY_ORDINAL_SET_MISMATCH"):
        compare_ppr_v1(
            identity=ident,
            reference_receipt=nx_receipt,
            challenger_receipt=cg_receipt,
            reference_scores=reference,
            challenger_scores=extra,
            dangling_ordinals=dangling_ordinals(ident),
        )


def test_structural_pagerank_rejects_empty_seeds_and_nan_weight():
    from atlas_graph_runtime.contracts import TypedGraphEdge
    from atlas_graph_runtime.networkx_executor import run_structural_pagerank_v1

    with pytest.raises(ValueError, match="PPR_SEEDS_REQUIRED"):
        run_structural_pagerank_v1(
            graph_revision="graph:v1",
            expected_graph_revision="graph:v1",
            node_ordinals=[0, 1],
            edges=[TypedGraphEdge(src_ordinal=0, dst_ordinal=1, kind="imports", weight=0.9)],
            seed_weights={},
        )
    with pytest.raises(ValueError, match="ATLAS_GRAPH_EDGE_WEIGHT_INVALID"):
        run_structural_pagerank_v1(
            graph_revision="graph:v1",
            expected_graph_revision="graph:v1",
            node_ordinals=[0, 1],
            edges=[TypedGraphEdge(src_ordinal=0, dst_ordinal=1, kind="imports", weight=float("nan"))],
        )
