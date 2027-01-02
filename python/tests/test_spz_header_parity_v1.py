"""Phase 2 SPZ parity: Python scene_3d_block_pipeline_v1 vs TS spz-loader.ts header/RUB/TOC contracts."""
from __future__ import annotations

import struct
import sys
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT / "python"))

from atlas_compute.scene_3d_block_pipeline_v1 import (  # noqa: E402
    SPZ_COORDINATE_RUB_V1,
    SPZ_EXT_ADOBE_COORDINATE_SYSTEM_V1,
    SPZ_MAGIC_LE_V1,
    SPZ_VERSION_V4,
    validate_spz_v4_header_v1,
)


def _make_spz_v4_bytes(
    *,
    magic: int = SPZ_MAGIC_LE_V1,
    version: int = SPZ_VERSION_V4,
    num_points: int = 128,
    sh_degree: int = 0,
    fractional_bits: int = 12,
    flags: int = 0x2,
    coord_sys: int = SPZ_COORDINATE_RUB_V1,
) -> bytes:
    # 32B header + 12B Adobe coordinate-system extension + 16B TOC payload
    ext_record = struct.pack("<III", SPZ_EXT_ADOBE_COORDINATE_SYSTEM_V1, 4, coord_sys)
    toc_offset = 32 + len(ext_record)
    header = struct.pack(
        "<IIIBBBBIIII",
        magic,
        version,
        num_points,
        sh_degree,
        fractional_bits,
        flags,
        0,  # reserved
        toc_offset,
        0,
        0,
        0,
    )
    assert len(header) == 32
    return header + ext_record + (b"\x00" * 16)


def test_phase2_spz_constants_match_ts_spz_loader():
    assert SPZ_MAGIC_LE_V1 == 0x5053474E  # b"NGSP"
    assert SPZ_VERSION_V4 == 4
    assert SPZ_COORDINATE_RUB_V1 == 4


def test_phase2_spz_v4_header_validates_rub_and_rejects_bad_coords_or_version():
    valid = _make_spz_v4_bytes(num_points=46131)
    meta = validate_spz_v4_header_v1(valid)
    assert meta["format"] == "spz_v4"
    assert meta["version"] == 4
    assert meta["coordinateSystem"] == "RUB"
    assert meta["numPoints"] == 46131

    # Non-RUB coordinate system (e.g. 1 = LDB) must fail closed
    bad_coord = _make_spz_v4_bytes(coord_sys=1)
    with pytest.raises(ValueError, match="RUB"):
        validate_spz_v4_header_v1(bad_coord)

    # Unsupported version (e.g. 3) must fail closed
    bad_ver = _make_spz_v4_bytes(version=3)
    with pytest.raises(ValueError, match="SPZ_UNSUPPORTED_VERSION"):
        validate_spz_v4_header_v1(bad_ver)

    # Bad magic must fail closed
    bad_magic = _make_spz_v4_bytes(magic=0x12345678)
    with pytest.raises(ValueError):
        validate_spz_v4_header_v1(bad_magic)
