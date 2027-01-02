"""Cross-language parity tests for `morph_weight_codec_v1.py` (MORPH-08)."""
from __future__ import annotations

import sys
from pathlib import Path

import numpy as np
import pytest

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT / "python"))

from atlas_spatial.morph_weight_codec_v1 import (  # noqa: E402
    MORPH_WEIGHT_CODEC_ABI_V1,
    decode_morph_weights_v1,
    encode_morph_weights_v1,
)


def test_morph_codec_matches_ts_frozen_fixture_bytes_exactly():
    assert MORPH_WEIGHT_CODEC_ABI_V1 == "atlas.morph-weight-codec.v1"
    fixture = [0.0, 0.25, 0.4, 0.5, 1.0]
    assert list(encode_morph_weights_v1(fixture, "UINT8")) == [0, 64, 102, 128, 255]
    assert list(encode_morph_weights_v1(fixture, "UINT4")) == [0x40, 0x86, 0x0F]

    sample = np.linspace(0.0, 1.0, 1001)
    u8_bytes = encode_morph_weights_v1(sample, "UINT8")
    u8 = decode_morph_weights_v1(u8_bytes, len(sample), "UINT8")
    u4 = decode_morph_weights_v1(encode_morph_weights_v1(sample, "UINT4"), len(sample), "UINT4")
    # Mathematical quantization bound in float64 (matches C++ and TS <= 0.0019608)
    assert float(np.max(np.abs(np.frombuffer(u8_bytes, dtype=np.uint8).astype(np.float64) / 255.0 - sample))) <= 0.0019608
    # Float32 decoded output adds ~3e-8 IEEE-754 representation rounding
    assert float(np.max(np.abs(u8.astype(np.float64) - sample))) <= (1.0 / 510.0) + 1e-7
    assert float(np.max(np.abs(u4.astype(np.float64) - sample))) <= 0.0333334


def test_morph_codec_fails_closed():
    with pytest.raises(ValueError, match="INVALID_WEIGHT"):
        encode_morph_weights_v1([float("nan")], "UINT8")
    with pytest.raises(ValueError, match="NONZERO_TAIL_NIBBLE"):
        decode_morph_weights_v1(bytes([0x10]), 1, "UINT4")
