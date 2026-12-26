from __future__ import annotations

import math
import pytest

from python.atlas_compute.acepkt19_numerical_observations_v1 import (
    assert_13d_abi_untouched_v1,
    compute_eligible_numerical_observations_v1,
)


def test_acepkt19_selects_eligible_rows_masks_missing_and_keeps_13d_abi_clean() -> None:
    abi = assert_13d_abi_untouched_v1()
    assert abi["dimensions"] == 13
    assert abi["centroidCachePolicyFlagsAbsent"] is True

    query = [1.0, 0.0, 0.0, 0.0]
    rows = [
        {"canonicalId": "c1", "eligible": True, "vector": [1.0, 0.0, 0.0, 0.0]},
        {"canonicalId": "c2", "eligible": False, "vector": [1.0, 0.0, 0.0, 0.0]},  # ineligible -> excluded, not zeroed
        {"canonicalId": "c3", "eligible": True, "vector": None},  # missing -> masked 0x0
        {"canonicalId": "c4", "eligible": True, "vector": [0.0, 0.0, 0.0, 0.0]},  # zero norm -> excluded
        {"canonicalId": "c5", "eligible": True, "vector": [math.nan, 0.0, 0.0, 0.0]},  # non-finite -> excluded
        {"canonicalId": "c6", "eligible": True, "vector": [0.0, 1.0, 0.0, 0.0]},  # orthogonal -> cosine 0.0
    ]

    res = compute_eligible_numerical_observations_v1(query, rows)
    assert res["backendDispatched"] == "cpu_scalar_fp64"
    assert res["selectedEligibleCount"] == 3
    assert res["excludedCount"] == 3
    assert res["databaseWritesPerformed"] is False
    assert res["canonicalAuthority"] is False

    by_id = {o["canonicalId"]: o for o in res["observations"]}
    assert by_id["c1"]["presenceMaskHex"] == "0x7"
    assert by_id["c1"]["values"]["cosine_similarity"] == 1.0
    assert by_id["c3"]["status"] == "MISSING_VECTOR_MASKED"
    assert by_id["c3"]["presenceMask"] == 0
    assert by_id["c3"]["values"]["cosine_similarity"] is None
    assert by_id["c6"]["values"]["cosine_similarity"] == 0.0

    excl_reasons = {e["canonicalId"]: e["reason"] for e in res["excludedRows"]}
    assert excl_reasons["c2"] == "INELIGIBLE_ROW_NOT_SELECTED"
    assert excl_reasons["c4"] == "CANDIDATE_ZERO_OR_DEGENERATE_NORM"
    assert excl_reasons["c5"] == "CANDIDATE_NON_FINITE_ELEMENT"

    # Zero-norm query fails closed
    with pytest.raises(ValueError, match="QUERY_ZERO_OR_DEGENERATE_NORM"):
        compute_eligible_numerical_observations_v1([0.0, 0.0, 0.0, 0.0], rows)
