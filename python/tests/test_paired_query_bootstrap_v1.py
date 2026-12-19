import pytest

from atlas_graph_runtime.real_graph_sage_fusion_v3 import (
    paired_query_bootstrap_v1, compare_reviewed_ranking_queries_v1, ranking_feature_coverage_v1,
)
from atlas_graph_runtime.tree_node_ppr_hmm_multihead_ranker_v1 import ATLAS_RANK_FEATURE_NAMES_V1
import numpy as np


def test_paired_bootstrap_preserves_pairing_and_reproducibility():
    result = paired_query_bootstrap_v1([.1, .2, .3], [.2, .3, .4])
    assert result["meanDelta"] == pytest.approx(.1)
    assert result["ci95"] == pytest.approx([.1, .1])
    assert result == paired_query_bootstrap_v1([.1, .2, .3], [.2, .3, .4])
    with pytest.raises(ValueError, match="BOOTSTRAP_INPUT_INVALID"):
        paired_query_bootstrap_v1([1], [1, 2])


def test_paired_ranking_requires_identity_and_keeps_abstentions_separate():
    q = {"queryId": "q1", "reviewReceipt": "review:1", "traceReceipt": "trace:1",
         "candidateIds": ["a", "b"], "relevance": [1, 0],
         "baselineScores": [0, 1], "challengerScores": [1, 0]}
    result = compare_reviewed_ranking_queries_v1([q])
    assert result["ndcgDelta"]["meanDelta"] > 0
    assert not result["promotionEligible"]
    with pytest.raises(ValueError, match="PROVENANCE_INVALID"):
        compare_reviewed_ranking_queries_v1([q, q])
    with pytest.raises(ValueError, match="ALIGNMENT_INVALID"):
        compare_reviewed_ranking_queries_v1([{**q, "candidateIds": ["a", "a"]}])
    result = compare_reviewed_ranking_queries_v1([{**q, "relevance": [0, 0]}])
    assert result["ndcgDelta"] is None and result["noRelevantQueries"] == 1


def test_feature_coverage_uses_explicit_order_and_missing_mask():
    mask = np.ones((2, 13), dtype=bool)
    mask[:, :3] = False
    result = ranking_feature_coverage_v1(mask, feature_names=ATLAS_RANK_FEATURE_NAMES_V1)
    assert result["overall"] == pytest.approx(10 / 13)
    assert not result["meetsAggregateCoverageFloor"]
    with pytest.raises(ValueError, match="ABI_INVALID"):
        ranking_feature_coverage_v1(mask, feature_names=ATLAS_RANK_FEATURE_NAMES_V1[::-1])


def test_grouped_metrics_count_every_relevant_hit():
    from atlas_graph_runtime.real_graph_sage_fusion_v3 import evaluate_leakage_free_grouped_ranking_v4
    result = evaluate_leakage_free_grouped_ranking_v4(["q"] * 4, [1, 0, 1, 1], [4, 3, 2, 1], k=3)
    assert result["precisionAtK"] == pytest.approx(2 / 3, abs=1e-6)
    assert result["mapAtK"] == pytest.approx((1 + 2 / 3) / 3, abs=1e-6)
    assert result["recallAtKPool"] == pytest.approx(2 / 3, abs=1e-6)
