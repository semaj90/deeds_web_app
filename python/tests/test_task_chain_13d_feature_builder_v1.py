from __future__ import annotations

import pytest

from atlas_graph_runtime.task_chain_13d_feature_builder_v1 import (
    ROW_STRUCT,
    pack_feature_row_13d_v1,
    unpack_feature_row_13d_v1,
)


def test_pack_and_unpack_canonical_13d_le_row():
    mask, vec, raw = pack_feature_row_13d_v1({
        0: 0.875,   # eg2_768_cos
        4: 18.25,   # bm25_csr_norm
        9: 1.0,     # explicit_symbol_hit
        10: None,   # unavailable -> bit must stay 0
        12: 3.5,    # byte_span_log_norm
    })
    assert len(raw) == 54 == ROW_STRUCT.size
    expected_mask = (1 << 0) | (1 << 4) | (1 << 9) | (1 << 12)
    assert mask == expected_mask
    assert vec[10] == 0.0

    um, uvec = unpack_feature_row_13d_v1(raw)
    assert um == expected_mask
    assert uvec[0] == pytest.approx(0.875)
    assert uvec[4] == pytest.approx(18.25)
    assert uvec[9] == pytest.approx(1.0)
    assert uvec[12] == pytest.approx(3.5)


def test_rejects_invalid_bits_non_finite_and_bad_lengths():
    with pytest.raises(ValueError, match="INVALID_FEATURE_BIT"):
        pack_feature_row_13d_v1({13: 1.0})
    with pytest.raises(ValueError, match="NON_FINITE_FEATURE_VALUE"):
        pack_feature_row_13d_v1({0: float("nan")})
    with pytest.raises(ValueError, match="INVALID_ROW_BYTE_LENGTH"):
        unpack_feature_row_13d_v1(b"\x00" * 10)
