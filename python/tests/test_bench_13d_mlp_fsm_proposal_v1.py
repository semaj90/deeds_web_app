import importlib.util
from pathlib import Path
import numpy as np

SPEC = importlib.util.spec_from_file_location(
    "bench_13d_mlp_fsm_proposal_v1",
    Path(__file__).resolve().parents[2] / "scripts" / "atlas" / "bench-13d-mlp-fsm-proposal-v1.py",
)
MOD = importlib.util.module_from_spec(SPEC)
assert SPEC and SPEC.loader
SPEC.loader.exec_module(MOD)


def test_13d_mlp_comparison_and_fsm_mask_bounds():
    receipt = MOD.evaluate_13d_models(epochs=15)
    assert receipt["status"] == "FIXTURE_PROVEN"
    assert receipt["acceptedLabel"] is None
    assert receipt["canonicalAuthority"] is False
    assert receipt["writesPerformed"] is False
    assert receipt["hiddenStatePersisted"] is False
    for name in ("logistic_regression_13d", "relu_mlp_13d", "swiglu_mlp_13d", "residual_mlp_13d"):
        assert name in receipt["models"]
        assert receipt["models"][name]["acceptedLabel"] is None
        assert 0.0 <= receipt["models"][name]["valAccuracy"] <= 1.0

    proposals = receipt["fsmActionProposals"]
    assert 1 <= len(proposals) <= 4
    # Ineligible PROPOSE_PATCH (logit 9.9) was masked out before softmax
    assert all(p["action"] in ("READ_EVIDENCE", "RUN_FOUR_LANE_RRF", "RUN_STRUCTURAL_PAGERANK") for p in proposals)
    assert all(p["acceptedLabel"] is None and p["proposalOnly"] is True for p in proposals)
    assert np.isclose(sum(p["proposalScore"] for p in proposals), 1.0, atol=1e-5)


def test_all_masked_fsm_actions_fail_closed():
    import pytest
    logits = np.array([1.0, 2.0, 3.0, 4.0, 5.0, 6.0], dtype=np.float32)
    all_false = np.zeros(6, dtype=bool)
    with pytest.raises(ValueError, match="NO_ALLOWED_FSM_ACTIONS"):
        MOD.mask_and_propose_fsm_moves(logits, all_false)
