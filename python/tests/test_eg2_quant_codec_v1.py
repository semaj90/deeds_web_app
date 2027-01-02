"""Parity & invariant tests for atlas.eg2-quantized-codec.v1 Python oracle."""
from __future__ import annotations

import math
import pytest
from atlas_compute.eg2_quant_codec_v1 import (
    EG2_DEFAULT_BLOCK_SIZE_V1,
    hamming_distance_v1,
    join_uint8_nibbles_v1,
    pack_binary_sign_v1,
    pack_int4_blockwise_v1,
    pack_int4_fixed_scale_v1,
    split_uint8_nibbles_v1,
    unpack_int4_blockwise_v1,
    unpack_int4_fixed_scale_v1,
)


def test_illustrative_0xd5_fixture() -> None:
    packed = pack_int4_fixed_scale_v1([0.630, -0.380], scale=0.125)
    assert packed == bytes([0xD5])
    assert packed[0] & 0x0F == 5
    assert (packed[0] >> 4) & 0x0F == 13
    decoded = unpack_int4_fixed_scale_v1(packed, 2, scale=0.125)
    assert decoded == [0.625, -0.375]
    assert max(abs(a - b) for a, b in zip([0.630, -0.380], decoded)) == pytest.approx(0.005, abs=1e-9)


def test_odd_count_zero_tail_and_reject() -> None:
    packed = pack_int4_fixed_scale_v1([0.630, -0.380, 0.250], scale=0.125)
    assert packed == bytes([0xD5, 0x02])
    assert packed[-1] & 0xF0 == 0
    with pytest.raises(ValueError, match="NONZERO_TAIL_NIBBLE"):
        unpack_int4_fixed_scale_v1(bytes([0xD5, 0x12]), 3, scale=0.125)


def test_blockwise_768d_480_bytes_and_binary_96_bytes() -> None:
    vec = [math.sin(i * 0.13) * 0.5 for i in range(768)]
    payload = pack_int4_blockwise_v1(vec, EG2_DEFAULT_BLOCK_SIZE_V1)
    assert len(payload.packed_codes) == 384
    assert len(payload.scales_f32_le) == 96
    assert payload.total_payload_bytes == 480
    rec = unpack_int4_blockwise_v1(payload)
    assert len(rec) == 768
    # Cosine similarity stays high for blockwise INT4
    dot = sum(a * b for a, b in zip(vec, rec))
    na = math.sqrt(sum(a * a for a in vec))
    nb = math.sqrt(sum(b * b for b in rec))
    assert dot / (na * nb) > 0.99

    bits = pack_binary_sign_v1(vec)
    assert len(bits) == 96
    assert hamming_distance_v1(bits, bits) == 0


def test_uint8_high_low_nibble_split() -> None:
    hi, lo, lo_bound, hi_bound = split_uint8_nibbles_v1(181)
    assert (hi, lo, lo_bound, hi_bound) == (11, 5, 176, 191)
    assert join_uint8_nibbles_v1(hi, lo) == 181
