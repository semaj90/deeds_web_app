#!/usr/bin/env python3
"""Unit tests for `atlas_compute.world_packet_v1` (PSW-08 / PSW-19)."""
from __future__ import annotations

import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from atlas_compute.world_packet_v1 import (
    UNBOUND_EVIDENCE_ORDINAL_V1,
    assemble_world_packet_v1,
    decode_evidence_dict_v1,
    decode_footprint_stream_v1,
    decode_world_packet_v1,
    encode_evidence_dict_v1,
    encode_footprint_stream_v1,
    simplify_footprint_ring_v1,
)

VALID_SHA = "a" * 64


def _sample_packet() -> dict:
    return {
        "anchorLatDeg": 37.7749,
        "anchorLonDeg": -122.4194,
        "tileWidthM": 100.0,
        "quantBits": 16,
        "grids": [
            {
                "layerId": 1,
                "width": 4,
                "height": 4,
                "bitsPerCell": 4,
                "cells": list(range(16)),
            }
        ],
        "buildings": [
            {
                "buildingId": 101,
                "tileX": -2,
                "tileY": 3,
                "localXMm": 12000,
                "localZMm": 24000,
                "heightCm": 850,
                "floors": 2,
                "roofArchetype": 1,
                "facadeDictId": 4,
                "paletteId": 2,
                "sourceClass": 2,
                "yawQ16": 16384,
                "roomTemplateId": 0,
                "seed": 42,
                "evidenceOrdinal": 0,
            },
            {
                "buildingId": 102,
                "tileX": 0,
                "tileY": 0,
                "localXMm": 5000,
                "localZMm": 5000,
                "heightCm": 420,
                "floors": 1,
                "roofArchetype": 0,
                "facadeDictId": 0,
                "paletteId": 1,
                "sourceClass": 0,
                "yawQ16": 0,
                "roomTemplateId": 0,
                "seed": 99,
            },
        ],
        "footprints": [
            {
                "buildingId": 101,
                "ringXZ": [[0, 0], [5, 0.01], [10, 0], [10, 8], [0, 8], [0, 0]],
            }
        ],
        "evidenceDict": [
            {
                "ordinal": 0,
                "evidenceId": "ev-exhibit-01",
                "sourceRevision": "rev-1",
                "contentSha256": VALID_SHA,
            }
        ],
    }


def test_roundtrip_packet_and_fields() -> None:
    pkt = assemble_world_packet_v1(_sample_packet())
    assert pkt["withinTargetBudget"] is True
    dec = decode_world_packet_v1(pkt["bytes"])
    assert dec["payloadSha256"] == pkt["payloadSha256"]
    assert dec["sourceClassCounts"] == {"synthetic": 1, "inferred": 0, "observed": 1}
    assert dec["buildings"][0]["tileX"] == -2
    assert dec["buildings"][0]["evidenceOrdinal"] == 0
    assert dec["buildings"][1]["evidenceOrdinal"] == UNBOUND_EVIDENCE_ORDINAL_V1
    assert dec["grids"][0]["cells"] == list(range(16))
    assert len(dec["footprints"][0]["ringXZ"]) == 4
    assert dec["evidenceDict"][0]["evidenceId"] == "ev-exhibit-01"


def test_fail_closed_validation() -> None:
    assert len(simplify_footprint_ring_v1([[0, 0], [5, 0.02], [10, 0], [10, 10], [0, 10]], 0.05)) == 4
    fp = encode_footprint_stream_v1([{"buildingId": 1, "ringXZ": [[0, 0], [4, 0], [4, 4], [0, 4]]}])
    assert len(decode_footprint_stream_v1(fp)) == 1
    with pytest.raises(ValueError, match="TRUNCATED"):
        decode_footprint_stream_v1(fp[:-1])

    with pytest.raises(ValueError, match="DUPLICATE"):
        encode_evidence_dict_v1([
            {"ordinal": 0, "evidenceId": "a", "sourceRevision": "r", "contentSha256": VALID_SHA},
            {"ordinal": 0, "evidenceId": "b", "sourceRevision": "r", "contentSha256": VALID_SHA},
        ])
    ed = encode_evidence_dict_v1([{"ordinal": 0, "evidenceId": "a", "sourceRevision": "r", "contentSha256": VALID_SHA}])
    assert len(decode_evidence_dict_v1(ed)) == 1

    bad_obs = _sample_packet()
    bad_obs["buildings"][0].pop("evidenceOrdinal")
    with pytest.raises(ValueError, match="OBSERVED_MISSING_EVIDENCE"):
        assemble_world_packet_v1(bad_obs)

    raw = bytearray(assemble_world_packet_v1(_sample_packet())["bytes"])
    tampered = bytes(raw[:-1] + bytes([raw[-1] ^ 1]))
    with pytest.raises(ValueError, match="SHA256_MISMATCH"):
        decode_world_packet_v1(tampered)

    bad_res = bytearray(assemble_world_packet_v1(_sample_packet())["bytes"])
    bad_res[45] = 1
    with pytest.raises(ValueError, match="RESERVED_NONZERO"):
        decode_world_packet_v1(bytes(bad_res))
