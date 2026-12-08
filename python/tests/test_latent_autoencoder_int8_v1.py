from __future__ import annotations

import numpy as np
import pytest

from python.atlas_compute.latent_autoencoder import (
    dequantize_int8_rows_v1,
    evaluate_int8_candidate_retrieval_v1,
    quantize_int8_rows_v1,
)


def test_rowwise_int8_roundtrip_is_bounded_and_zero_rows_are_safe() -> None:
    values = np.asarray([[1.0, -0.5, 0.25], [0.0, 0.0, 0.0]], dtype=np.float32)
    codes, scales = quantize_int8_rows_v1(values)
    decoded = dequantize_int8_rows_v1(codes, scales)

    assert codes.dtype == np.int8
    assert codes.min() >= -127
    assert codes.max() <= 127
    assert scales.shape == (2,)
    assert scales[1] == 1.0
    assert np.max(np.abs(decoded[0] - values[0])) <= scales[0] / 2 + 1e-7
    assert np.array_equal(decoded[1], values[1])


def test_int8_retrieval_reports_candidate_ranking_and_storage_separately() -> None:
    candidates = np.eye(6, 8, dtype=np.float32)
    queries = candidates.copy()
    receipt = evaluate_int8_candidate_retrieval_v1(
        queries,
        candidates,
        k=2,
        excluded_candidate_ordinals=list(range(6)),
    )

    assert receipt["status"] == "FIXTURE_OR_FROZEN_COHORT_ONLY"
    assert receipt["authority"] == "PROPOSAL_ONLY"
    assert receipt["canonicalAuthority"] is False
    assert receipt["retrievalVote"] is False
    assert receipt["recallAtKVsFp32"] == 1.0
    assert receipt["fp32PayloadBytes"] == 6 * 8 * 4
    assert receipt["int8PayloadBytes"] == 6 * (8 + 4)
    assert receipt["judgedRelevance"] is False


@pytest.mark.parametrize(
    ("values", "message"),
    [
        (np.asarray([1.0, 2.0], dtype=np.float32), "EXPECTED_NONEMPTY_MATRIX"),
        (np.asarray([[np.nan, 1.0]], dtype=np.float32), "NON_FINITE_INPUT"),
        (np.asarray([[np.inf, 1.0]], dtype=np.float32), "NON_FINITE_INPUT"),
    ],
)
def test_quantizer_rejects_malformed_or_nonfinite_values(values: np.ndarray, message: str) -> None:
    with pytest.raises(ValueError, match=message):
        quantize_int8_rows_v1(values)


def test_dequantizer_rejects_bad_scales_and_reserved_minus_128() -> None:
    with pytest.raises(ValueError, match="SCALE_INVALID"):
        dequantize_int8_rows_v1(np.asarray([[1]], dtype=np.int8), np.asarray([0.0]))
    with pytest.raises(ValueError, match="RESERVED_NEGATIVE_128"):
        dequantize_int8_rows_v1(np.asarray([[-128]], dtype=np.int8), np.asarray([1.0]))
    with np.errstate(over="ignore"):
        with pytest.raises(ValueError, match="DEQUANTIZED_NON_FINITE"):
            dequantize_int8_rows_v1(np.asarray([[127]], dtype=np.int8), np.asarray([np.finfo(np.float32).max]))


def test_retrieval_evaluator_rejects_dimension_and_exclusion_mismatches() -> None:
    with pytest.raises(ValueError, match="SHAPE_MISMATCH"):
        evaluate_int8_candidate_retrieval_v1(np.ones((1, 3)), np.ones((4, 4)), k=1)
    with pytest.raises(ValueError, match="EXCLUSION_ROW_COUNT_MISMATCH"):
        evaluate_int8_candidate_retrieval_v1(np.ones((2, 3)), np.ones((4, 3)), k=1, excluded_candidate_ordinals=[0])
