import numpy as np
import pytest

from atlas_compute.semantic_tier_rank_v1 import assign_residency_tiers, build_prefilter_index, two_stage_rank


def _corpus(n=500, seed=3):
    v = np.random.default_rng(seed).standard_normal((n, 768)).astype(np.float32)
    return v / np.linalg.norm(v, axis=1, keepdims=True)


def test_full_pool_equals_exact_ranking():
    x = _corpus(); idx = build_prefilter_index(x)
    r = two_stage_rank(x[5], idx, x, k_prefilter=len(x), k=10)
    exact = np.lexsort((np.arange(len(x)), -(x @ x[5])))[:10].tolist()
    assert r["ordinals"] == exact and r["ordinals"][0] == 5


def test_small_pool_scores_are_exact_and_sorted():
    x = _corpus(); idx = build_prefilter_index(x)
    r = two_stage_rank(x[9], idx, x, k_prefilter=60, k=5)
    assert r["scores"] == sorted(r["scores"], reverse=True)
    for o, s in zip(r["ordinals"], r["scores"]):
        assert abs(float(x[o] @ x[9]) - s) < 1e-5
    assert set(r["ordinals"]) <= set(r["prefilterPool"]) and len(r["prefilterPool"]) == 60


def test_validation():
    x = _corpus(50); idx = build_prefilter_index(x)
    with pytest.raises(ValueError, match="INVALID_K"):
        two_stage_rank(x[0], idx, x, k_prefilter=3, k=5)
    with pytest.raises(ValueError, match="SHAPE_MISMATCH"):
        two_stage_rank(x[0], idx, x[:10], k_prefilter=10, k=5)


def test_tiers_partition_by_relevance_and_validate():
    s = np.arange(1000, dtype=np.float32)
    t = assign_residency_tiers(s, hot=10, warm=100)
    assert (t == "HOT").sum() == 10 and (t == "WARM").sum() == 90 and (t == "COLD").sum() == 900
    assert (t[-10:] == "HOT").all()
    with pytest.raises(ValueError):
        assign_residency_tiers(s, hot=10, warm=5)
