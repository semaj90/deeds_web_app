from __future__ import annotations

import runpy
import hashlib
import struct
from pathlib import Path

import pytest
import numpy as np
from pydantic import ValidationError


REPO_ROOT = Path(__file__).resolve().parents[2]
SERVER = REPO_ROOT / "scripts" / "atlas" / "gemma2-onnx-embed-server-v1.py"
MODULE = runpy.run_path(str(SERVER), run_name="eg2_multimodal_contract_test")


def test_server_module_imports_and_tokenize_contract_is_bound_to_tokenize_model() -> None:
    request = MODULE["TokenizeRequest"](texts=["valid input"])
    assert request.texts == ["valid input"]
    with pytest.raises(ValidationError):
        MODULE["TokenizeRequest"](texts=["   "])


def test_binary_tensor_contract_accepts_empty_dynamic_modality_shape() -> None:
    request = MODULE["MultimodalRunRequestV1"](
        feeds={"image_features": {"dtype": "float32", "dims": [0, 512], "data": b""}},
        outputs=["image_features"],
    )
    assert request.feeds["image_features"].dims == [0, 512]
    assert request.feeds["image_features"].data == b""


def test_binary_tensor_contract_rejects_shape_byte_mismatch() -> None:
    with pytest.raises(ValidationError):
        MODULE["MultimodalRunRequestV1"](
            feeds={"pixel_values": {"dtype": "float32", "dims": [1, 2], "data": b"\x00\x00\x00\x00"}},
            outputs=["image_features"],
        )


def test_worker_contract_requires_messagepack_dependency_for_binary_packets() -> None:
    from python.atlas_graph_runtime import duckdb_bytea_rpc_packet_v1 as codec

    if codec._msgpack is not None:
        pytest.skip("MessagePack is installed; absence gate is not applicable")
    body = b"\x90"  # valid empty MessagePack array
    packet = struct.pack("<4sBBI", b"ARPC", 1, 1, len(body)) + body + hashlib.sha256(body).digest()
    with pytest.raises(RuntimeError, match="RPC_MSGPACK_CODEC_UNAVAILABLE"):
        codec.decode_rpc_packet_v1(packet)


def test_messagepack_rpc_roundtrip_preserves_tensor_bytes_when_installed() -> None:
    from python.atlas_graph_runtime import duckdb_bytea_rpc_packet_v1 as codec

    if codec._msgpack is None:
        pytest.skip("MessagePack is not installed; binary bridge environment is not provisioned")
    payload = {
        "schema": "atlas.eg2-multimodal-request.v1",
        "feeds": {"input_features": {"dtype": "float32", "dims": [2], "data": struct.pack("<2f", 0.25, -0.5)}},
    }
    packet = codec.encode_rpc_packet_v1(payload)
    assert struct.unpack("<4sBBI", packet[:10])[2] == 1
    assert codec.decode_rpc_packet_v1(packet) == payload


@pytest.mark.parametrize(("modality", "feature_graph", "feature_name"), [("image", "vision", "image_features"), ("audio", "audio", "audio_features")])
def test_composed_worker_keeps_media_features_inside_python(modality: str, feature_graph: str, feature_name: str) -> None:
    calls: list[tuple[str, list[str], dict[str, np.ndarray]]] = []

    class FakeSession:
        def __init__(self, name: str) -> None:
            self.name = name

        def run(self, outputs: list[str], feeds: dict[str, np.ndarray]) -> list[np.ndarray]:
            calls.append((self.name, outputs, feeds))
            if self.name == "text":
                assert feeds[feature_name].shape == (2, 512)
                assert feeds["image_features" if modality == "audio" else "audio_features"].shape == (0, 512)
                return [np.ones((1, 768), dtype=np.float32)]
            return [np.ones((2, 512), dtype=np.float32)]

    session_pools = {
        "text": __import__("queue").Queue(maxsize=1),
        feature_graph: __import__("queue").Queue(maxsize=1),
    }
    session_pools["text"].put(FakeSession("text"))
    session_pools[feature_graph].put(FakeSession(feature_graph))
    feeds = {
        "input_ids": np.asarray([[1, 2]], dtype=np.int64),
        "attention_mask": np.asarray([[1, 1]], dtype=np.int64),
        **(
            {"pixel_values": np.ones((1, 4, 768), dtype=np.float32), "pixel_position_ids": np.zeros((1, 4, 2), dtype=np.int64)}
            if modality == "image"
            else {"input_features": np.ones((1, 4, 128), dtype=np.float32), "input_features_mask": np.ones((1, 4), dtype=np.bool_)}
        ),
    }
    result = MODULE["_run_multimodal_embedding_chain_v1"](modality, feeds, session_pools)
    assert result.shape == (1, 768)
    assert [name for name, _, _ in calls] == [feature_graph, "text"]
    assert calls[0][1] == ["image_features" if modality == "image" else "audio_features"]
    assert calls[1][1] == ["sentence_embedding"]
