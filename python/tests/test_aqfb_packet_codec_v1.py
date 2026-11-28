from __future__ import annotations

import numpy as np
import pytest

from python.atlas_graph_runtime.aqfb_packet_codec_v1 import (
    AQFB_HEADER_STRUCT,
    AQFB_MAGIC,
    decode_aqfb_isoquant4_packet_v1,
    encode_aqfb_isoquant4_packet_v1,
    unpack_aqfb_header_v1,
)


def test_aqfb_64_byte_header_and_768d_isoquant4_roundtrip() -> None:
    assert AQFB_HEADER_STRUCT.size == 64

    rng = np.random.default_rng(19)
    vecs = rng.normal(size=(5, 768)).astype(np.float32)
    encoded = encode_aqfb_isoquant4_packet_v1(
        vecs,
        variant="isoquant_fast",
        lod_tier=0,
        nes_domain_lut=3,
        occupancy_group_id=2,
    )
    blob = encoded["packetBytes"]
    assert isinstance(blob, bytes)
    assert len(blob) == 64 + 5 * 4 + 5 * 384

    hdr = unpack_aqfb_header_v1(blob)
    assert hdr.version == 2
    assert hdr.dims == 768
    assert hdr.row_count == 5
    assert hdr.nes_domain_lut == 3
    assert hdr.lod_tier == 0

    decoded = decode_aqfb_isoquant4_packet_v1(blob)
    deq = decoded["vectors"]
    assert deq.shape == (5, 768)
    assert np.isfinite(deq).all()
    assert blob[:4] == b"BFQA"
    unit_orig = vecs / np.linalg.norm(vecs, axis=1, keepdims=True)
    cosines = np.sum(unit_orig * deq, axis=1)
    assert float(np.min(cosines)) >= 0.96


def test_aqfb_v1_128d_and_malformed_packet_rejections() -> None:
    rng = np.random.default_rng(7)
    vecs = rng.normal(size=(3, 128)).astype(np.float32)
    encoded = encode_aqfb_isoquant4_packet_v1(vecs, variant="none", lod_tier=2, nes_domain_lut=1)
    blob = encoded["packetBytes"]
    assert len(blob) == 64 + 3 * 4 + 3 * 64

    hdr = unpack_aqfb_header_v1(blob)
    assert hdr.version == 1
    assert hdr.dims == 128
    assert blob[61] == 2

    with pytest.raises(ValueError, match="AQFB_HEADER_TOO_SHORT"):
        unpack_aqfb_header_v1(blob[:32])

    with pytest.raises(ValueError, match="AQFB_BAD_MAGIC"):
        unpack_aqfb_header_v1(b"XXXX" + blob[4:])

    with pytest.raises(ValueError, match="AQFB_PAYLOAD_TRUNCATED"):
        decode_aqfb_isoquant4_packet_v1(blob[:-4])
