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


def test_full_split_ideal_penalizes_unretrieved_relevant_documents():
    from atlas_graph_runtime.real_graph_sage_fusion_v3 import evaluate_leakage_free_grouped_ranking_v4 as evaluate
    pool = evaluate(["q", "q"], [1, 0], [2, 1], k=2)
    full = evaluate(["q", "q"], [1, 0], [2, 1], k=2, split_relevance_by_group={"q": [3, 1, 0]})
    assert pool["ndcgAtK"] == 1
    assert 0 < full["ndcgAtK"] < 1
    assert full["recallAtKSplitTotal"] == .5
    with pytest.raises(ValueError, match="POOL_RELEVANCE_NOT_IN_SPLIT"):
        evaluate(["q"], [2], [1], split_relevance_by_group={"q": [1]})
    with pytest.raises(ValueError, match="SPLIT_RELEVANCE_TOTAL_MISMATCH"):
        evaluate(["q"], [1], [1], split_relevance_by_group={"q": [1]}, split_total_relevant_by_group={"q": 2})
    with pytest.raises(ValueError, match="INVALID_RANKING_EVAL_VALUES"):
        evaluate(["q"], [1], [float("nan")])


def test_reviewed_comparison_exposes_ideal_scope():
    q = {"queryId": "q", "reviewReceipt": "review", "traceReceipt": "trace", "candidateIds": ["a", "b"],
         "relevance": [1, 0], "baselineScores": [1, 0], "challengerScores": [1, 0]}
    assert compare_reviewed_ranking_queries_v1([q])["fullSplitQueryCount"] == 0
    result = compare_reviewed_ranking_queries_v1([{**q, "splitRelevance": [3, 1, 0]}])
    assert result["fullSplitQueryCount"] == 1
    assert result["queries"][0]["idealScope"] == "FULL_SPLIT"


def test_source_bootstrap_groups_transitive_witnesses_and_refuses_single_group_ci():
    from atlas_graph_runtime.real_graph_sage_fusion_v3 import paired_source_bootstrap_v1
    rows = [{"queryId": "a", "sourceRefs": ["x"], "baseline": 0, "challenger": 1},
            {"queryId": "b", "sourceRefs": ["x", "y"], "baseline": 0, "challenger": 1},
            {"queryId": "c", "sourceRefs": ["y"], "baseline": 1, "challenger": 0}]
    assert paired_source_bootstrap_v1(rows)["ci95"] is None
    rows.append({"queryId": "d", "sourceRefs": ["z"], "baseline": 1, "challenger": 1})
    result = paired_source_bootstrap_v1(rows)
    assert result == paired_source_bootstrap_v1(rows)
    assert result["sourceGroupCount"] == 2 and result["meanDelta"] == .25
    assert len(result["ci95"]) == 2
    with pytest.raises(ValueError, match="SOURCE_BOOTSTRAP_ROW_INVALID"):
        paired_source_bootstrap_v1([rows[0], rows[0]])
