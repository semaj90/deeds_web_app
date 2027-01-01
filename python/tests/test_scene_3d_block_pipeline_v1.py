from __future__ import annotations

import math
import struct

import pytest

from python.atlas_compute.scene_3d_block_pipeline_v1 import (
    BLOCK_BYTES_V1,
    GLB_MAGIC_LE_V1,
    SPZ_MAGIC_LE_V1,
    build_ssr_to_csr_3d_manifest_v1,
    pack_hilbert_hamming_blocks_v1,
    prefilter_and_exact_rescore_v1,
    validate_glb_bytes_v1,
    validate_spz_v4_header_v1,
)


def test_acepkt14_4096b_hilbert_hamming_blocks_and_exact_cosine_rescore() -> None:
    entries = []
    vectors = {}
    for i in range(40):
        vec = [math.sin((i + 1) * (j + 1) * 0.03) for j in range(768)]
        cid = f"cand:{i:03d}"
        vectors[cid] = vec
        entries.append({"id": cid, "hilbert_key": (40 - i) * 7, "vector": vec})

    # 768-bit mode: 32 rows × 128B = 4096B per block -> 40 candidates = 2 blocks
    blocks_768 = pack_hilbert_hamming_blocks_v1(entries, mode="768bit")
    assert len(blocks_768) == 2
    assert len(blocks_768[0].payload_4096) == BLOCK_BYTES_V1
    assert blocks_768[0].active_rows == 32
    assert blocks_768[1].active_rows == 8
    # Hilbert ordering never drops candidates
    assert sum(b.active_rows for b in blocks_768) == 40
    # Trailing 32B pad on row 0 is zeroed
    assert blocks_768[0].payload_4096[96:128] == b"\x00" * 32

    res = prefilter_and_exact_rescore_v1(
        vectors["cand:012"],
        blocks_768,
        vectors,
        max_hamming_dist=768,
        top_k=5,
    )
    assert res["recallAtK"] == 1.0
    assert res["topK"][0]["id"] == "cand:012"
    assert res["topK"][0]["hammingDistance"] == 0
    assert res["topK"][0]["cosine"] == 1.0

    # 128-bit mode: 256 rows × 16B = 4096B per block
    blocks_128 = pack_hilbert_hamming_blocks_v1(entries, mode="128bit")
    assert len(blocks_128) == 1
    assert len(blocks_128[0].payload_4096) == BLOCK_BYTES_V1
    assert blocks_128[0].active_rows == 40


def test_glb_spz_v4_validation_and_4096b_ssr_to_csr_manifest() -> None:
    glb = struct.pack("<III", GLB_MAGIC_LE_V1, 2, 16) + b"\x00\x00\x00\x00"
    glb_meta = validate_glb_bytes_v1(glb)
    assert glb_meta["format"] == "glb"
    assert glb_meta["byteLength"] == 16

    spz_header = struct.pack("<IIIBBB", SPZ_MAGIC_LE_V1, 4, 1000, 1, 12, 0x1) + b"\x00" * 17
    spz_meta = validate_spz_v4_header_v1(spz_header)
    assert spz_meta["format"] == "spz_v4"
    assert spz_meta["coordinateSystem"] == "RUB"
    assert spz_meta["shCoeffs"] == 3
    assert spz_meta["antialiased"] is True

    # Fail-closed on unsupported extension flag (0x2)
    spz_ext = struct.pack("<IIIBBB", SPZ_MAGIC_LE_V1, 4, 100, 0, 12, 0x2) + b"\x00" * 17
    with pytest.raises(ValueError, match="SPZ_EXTENSIONS_UNSUPPORTED"):
        validate_spz_v4_header_v1(spz_ext)

    manifest = build_ssr_to_csr_3d_manifest_v1(
        asset_id="friends-kitchen-build-14",
        source_format="blender_py",
        source_sha256="sha256:" + "a" * 64,
        artifact_meta=spz_meta,
        artifact_uri="/api/evidence/fixture/spz-source",
        pixel_ratio_calibrated=True,
        landmark_matches=15,
        estimated_focal_mm=31.7,
    )
    assert manifest["manifestUtf8Bytes"] <= 4096
    assert manifest["ssrCarriesRawBuffers"] is False
    assert manifest["calibration"]["landmarkMatches"] == 15
    assert manifest["calibration"]["estimatedFocalMm"] == 31.7
    assert manifest["csrWorkerOwner"].endswith("spz-decode.worker.ts")


def test_spz_extension_records_match_ts_loader() -> None:
    def build(records: bytes) -> bytes:
        head = struct.pack("<IIIBBBBI", SPZ_MAGIC_LE_V1, 4, 100, 0, 12, 0x2, 5, 32 + len(records))
        return head + b"\x00" * 12 + records

    rub = struct.pack("<III", 0xADBE0003, 4, 4)
    stamp = struct.pack("<II", 0x4C465001, 3) + b"abc"
    assert validate_spz_v4_header_v1(build(rub + stamp))["numPoints"] == 100
    for bad in (
        struct.pack("<III", 0xADBE0003, 4, 2),
        struct.pack("<III", 0x12345678, 4, 0),
        rub + rub,
        struct.pack("<II", 0x4C465001, 99),
    ):
        with pytest.raises(ValueError, match="SPZ_EXTENSIONS_UNSUPPORTED"):
            validate_spz_v4_header_v1(build(bad))
