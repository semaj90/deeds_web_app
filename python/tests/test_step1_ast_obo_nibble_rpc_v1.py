"""Unit tests for Step 1 AST/rg/OBO -> Nibble Bitset + Mode-7 + ARPC + Arrow IPC bundle."""

from __future__ import annotations

import hashlib

import pytest

from python.atlas_graph_runtime.duckdb_bytea_rpc_packet_v1 import decode_rpc_packet_v1
from python.atlas_graph_runtime.pg18_arrow_ipc_roundtrip_v1 import (
    compute_filtered_topk_from_arrow_ipc_v1,
    rejoin_and_verify_ordinals_v1,
)
from python.atlas_graph_runtime.step1_ast_obo_nibble_rpc_v1 import (
    build_step1_obo_nibble_rpc_bundle_v1,
    pack_nibbles_v1,
    unpack_nibbles_v1,
)


def _identity(*, source_bytes: bytes, start_byte: int, end_byte: int, candidate_uuid: str, input_text: str) -> dict:
    return {
        "source_bytes": source_bytes,
        "start_byte": start_byte,
        "end_byte": end_byte,
        "chunk_sha256": hashlib.sha256(source_bytes[start_byte:end_byte]).hexdigest(),
        "source_revision": "sha256:" + "a" * 64,
        "task_id": "task-fixture-eg2",
        "candidate_uuid": candidate_uuid,
        "embedding_input": input_text,
        "input_sha256": hashlib.sha256(input_text.encode()).hexdigest(),
        "representation_id": "semantic_768_eg2_trt_rtx_v1",
        "model_revision": "eg2-trt-epcontext@sha256:" + "b" * 64,
        # Fixture only. Production admission still requires a trusted worker receipt.
        "embedding": [1.0] + [0.0] * 767,
    }


def test_nibble_pack_unpack_roundtrip():
    vals = [0, 5, 10, 15, 7]
    packed = pack_nibbles_v1(vals)
    assert len(packed) == 3
    assert unpack_nibbles_v1(packed, len(vals)) == vals


def test_nibble_codec_layout_is_pinned_and_fails_closed():
    # Pins the existing owner's layout (low nibble = even index) so no second codec is needed.
    assert pack_nibbles_v1([0x1, 0x2, 0x3]) == bytes([0x21, 0x03])
    assert pack_nibbles_v1([]) == b""
    assert unpack_nibbles_v1(b"", 0) == []
    full = list(range(16))
    assert unpack_nibbles_v1(pack_nibbles_v1(full), 16) == full
    for bad in (-1, 16):
        with pytest.raises(ValueError, match="NIBBLE_OUT_OF_RANGE"):
            pack_nibbles_v1([1, bad])
    with pytest.raises(ValueError, match="NIBBLE_BUFFER_UNDERSIZED"):
        unpack_nibbles_v1(b"!", 3)
    with pytest.raises(ValueError, match="NIBBLE_BUFFER_UNDERSIZED"):
        unpack_nibbles_v1(b"", -1)


def test_step1_refuses_dictionary_that_would_collide_in_single_word_mask():
    source = b"symbol"
    base = _identity(source_bytes=source, start_byte=0, end_byte=len(source),
                     candidate_uuid="11111111-1111-4111-8111-111111111111", input_text="input")
    rows = [{**base, "source_ref": f"src/{i}.py", "symbol_name": f"symbol{i}", "symbol_kind": f"kind{i}"}
            for i in range(64)]
    with pytest.raises(ValueError, match="STEP1_PRESENCE_MASK_WORD_REQUIRED"):
        build_step1_obo_nibble_rpc_bundle_v1(extractions=rows, workspace_revision="sha256:" + "c" * 64)


def test_step1_refuses_missing_task_and_fake_four_dimensional_embedding():
    source = b"symbol"
    base = {**_identity(source_bytes=source, start_byte=0, end_byte=len(source),
                         candidate_uuid="11111111-1111-4111-8111-111111111111", input_text="input"),
            "source_ref": "src/example.py", "symbol_name": "example"}
    no_task = {**base, "task_id": ""}
    with pytest.raises(ValueError, match="STEP1_TASK_ID_REQUIRED"):
        build_step1_obo_nibble_rpc_bundle_v1(extractions=[no_task], workspace_revision="sha256:" + "c" * 64)
    four_dimensional = {**base, "embedding": [0.0, 0.0, 0.0, 1.0]}
    with pytest.raises(ValueError, match="STEP1_EG2_EMBEDDING_768_REQUIRED"):
        build_step1_obo_nibble_rpc_bundle_v1(extractions=[four_dimensional], workspace_revision="sha256:" + "c" * 64)


def test_step1_ast_obo_nibble_rpc_and_arrow_roundtrip():
    src = b"export function trainPolicyReranker() { return 1; }\n"
    cu_src = b"__global__ void warpTileKernel() {}\n"
    extractions = [
        {
            **_identity(source_bytes=src, start_byte=7, end_byte=37,
                        candidate_uuid="11111111-1111-4111-8111-111111111111", input_text="input one"),
            "source_ref": "sveltekit-frontend/src/lib/gpu/hypergraph-vertex-client.ts",
            "symbol_name": "streamHypergraphVerticesToWorker",
            "symbol_kind": "function",
            "domain_id": "ATLASDOM:gpu_compute",
            "score": 0.92,
            "active": True,
            "tile_u": 1.0,
            "tile_v": 2.0,
        },
        {
            **_identity(source_bytes=cu_src, start_byte=11, end_byte=30,
                        candidate_uuid="22222222-2222-4222-8222-222222222222", input_text="input two"),
            "source_ref": "kernels/warp_tile.cu",
            "symbol_name": "warpTileKernel",
            "symbol_kind": "cuda_kernel",
            "domain_id": "ATLASDOM:gpu_compute",
            "score": 0.60,
            "active": True,
            "tile_u": 2.0,
            "tile_v": 3.0,
        },
        {
            **_identity(source_bytes=b"TypewriterPrompt", start_byte=0, end_byte=16,
                        candidate_uuid="33333333-3333-4333-8333-333333333333", input_text="input three"),
            "source_ref": "sveltekit-frontend/src/lib/components/ui/TypewriterPrompt.svelte",
            "symbol_name": "TypewriterPrompt",
            "symbol_kind": "svelte_component",
            "domain_id": "ATLASDOM:ui",
            "score": 0.25,
            "active": False,  # masked out in lsb0 bitmask
            "tile_u": 3.0,
            "tile_v": 4.0,
        },
    ]

    bundle = build_step1_obo_nibble_rpc_bundle_v1(
        extractions=extractions,
        workspace_revision="sha256:" + "c" * 64,
        mode7_affine=(2.0, 0.0, 10.0, 0.0, 2.0, -4.0),
    )

    assert bundle.canonical_authority is False
    assert bundle.lod_tiers == ("LOD_1_5", "LOD_6_14", "LOD_15_20")
    assert bundle.mode7_world_coords[0] == (12.0, 0.0)
    assert unpack_nibbles_v1(bundle.nibble_bytes, 3) == [14, 9, 4]

    # Verify ARPC packet decodes cleanly
    decoded_rpc = decode_rpc_packet_v1(bundle.arpc_packet_bytes)
    assert decoded_rpc["schema"] == "atlas.step1-obo-nibble-rpc.v1"
    assert decoded_rpc["dictionary_scope"] == "COHORT_LOCAL_PROPOSAL_NOT_FROZEN_CROSS_COHORT"
    assert all(len(item["feature_presence_words"]) == 1 for item in decoded_rpc["tuples"])
    assert all(len(item["embedding_sha256_fp32_le"]) == 64 for item in decoded_rpc["tuples"])
    assert decoded_rpc["tuples"][1]["lang_id"] == "ATLASLANG:cuda_cpp"

    # Verify Arrow IPC + lsb0 bitmask + PUCT + 1:1 rejoin roundtrip
    chk, rev, ranked, res_arpc = compute_filtered_topk_from_arrow_ipc_v1(
        bundle.arrow_bundle.ipc_bytes,
        bitmask_bytes=bundle.bitmask_bytes,
        top_k=5,
    )
    # Ordinal 2 was active=False so only ordinals 0 and 1 survive
    assert [o for o, _, _ in ranked] == [0, 1]
    rejoined = rejoin_and_verify_ordinals_v1(
        expected_snapshot_checksum=chk,
        expected_workspace_revision=rev,
        ordinal_map=bundle.arrow_bundle.ordinal_map,
        bitmask_bytes=bundle.bitmask_bytes,
        arpc_bytes=res_arpc,
    )
    assert len(rejoined) == 2
