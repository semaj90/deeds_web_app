import importlib.util
import sys
from pathlib import Path

import numpy as np
import pytest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))
spec = importlib.util.spec_from_file_location(
    "eg2_tournament", ROOT / "scripts/atlas/bench-eg2-cpu-representation-tournament-v1.py"
)
tournament = importlib.util.module_from_spec(spec)
spec.loader.exec_module(tournament)


def test_filtered_topk_excludes_self_and_ineligible_even_when_k_is_large():
    scores = np.array([0.2, 0.9, 0.7, 0.7, 1.0], dtype=np.float32)
    assert tournament.eligible_topk(scores, bytes([0b01111]), 5, 1, 10).tolist() == [2, 3, 0]


def test_filtered_topk_empty_and_invalid_masks():
    scores = np.zeros(5, dtype=np.float32)
    assert tournament.eligible_topk(scores, b"\x00", 5, 0, 2).size == 0
    with pytest.raises(ValueError, match="UNUSED_TAIL_BITS"):
        tournament.eligible_topk(scores, b"\x80", 5, 0, 2)
    with pytest.raises(ValueError, match="BIT_BYTE_LENGTH"):
        tournament.eligible_topk(scores, b"", 5, 0, 2)


def test_filtered_topk_rejects_nonfinite_eligible_scores():
    scores = np.array([0.0, np.nan], dtype=np.float32)
    with pytest.raises(ValueError, match="nonfinite"):
        tournament.eligible_topk(scores, b"\x02", 2, 0, 1)
    assert tournament.eligible_topk(scores, b"\x01", 2, 1, 1).tolist() == [0]


def test_mrl_rejects_zero_norm_prefix():
    vectors = np.zeros((60, 768), dtype=np.float32)
    vectors[:, 700] = 1
    with pytest.raises(ValueError, match="invalid_prefix_norm"):
        tournament.mrl_tournament(vectors, np.array([0]), np.zeros((1, 50), dtype=np.uint32))
