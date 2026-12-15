from __future__ import annotations

import runpy
import hashlib
import json
import queue
import struct
from datetime import datetime, timedelta, timezone
from pathlib import Path
from types import SimpleNamespace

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


def test_gpu_worker_lease_binding_rechecks_generation_expiry_and_worker(monkeypatch, tmp_path) -> None:
    now = datetime.now(timezone.utc)
    lease = {
        "schema": "atlas.gpu-vram-lease.v1",
        "status": "GPU_LEASE_GRANTED",
        "owner": "eg2-index-task",
        "admissionState": "VERIFIED_STOPPED",
        "freeMiBAtGrant": 6200,
        "minFreeMiB": 2000,
        "grantedAt": (now - timedelta(minutes=1)).isoformat(),
        "expiresAt": (now + timedelta(minutes=30)).isoformat(),
        "leaseId": "a" * 32,
        "generation": 7,
        "gpuIdentity": "GPU-01234567-89ab-cdef-0123-456789abcdef",
        "workerInstanceId": "b" * 32,
    }
    lease_path = tmp_path / "gpu-vram-lease.json"
    lease_path.write_text(json.dumps(lease), encoding="utf-8")
    validator_globals = MODULE["validate_gpu_lease_binding_v1"].__globals__
    for name, value in {
        "ORT_PROVIDER_MODE": "trt_rtx",
        "GPU_LEASE_PATH": lease_path,
        "GPU_LEASE_ID": lease["leaseId"],
        "GPU_LEASE_GENERATION": str(lease["generation"]),
        "GPU_IDENTITY": lease["gpuIdentity"],
        "INSTANCE_ID": lease["workerInstanceId"],
    }.items():
        monkeypatch.setitem(validator_globals, name, value)

    assert MODULE["validate_gpu_lease_binding_v1"]()["leaseId"] == lease["leaseId"]

    lease["status"] = "LEASE_RELEASED"
    lease_path.write_text(json.dumps(lease), encoding="utf-8")
    with pytest.raises(ValueError, match="GPU_LEASE_NOT_ACTIVE"):
        MODULE["validate_gpu_lease_binding_v1"]()

    lease["status"] = "GPU_LEASE_GRANTED"
    lease["expiresAt"] = (now - timedelta(seconds=1)).isoformat()
    lease_path.write_text(json.dumps(lease), encoding="utf-8")
    with pytest.raises(ValueError, match="GPU_LEASE_EXPIRED"):
        MODULE["validate_gpu_lease_binding_v1"]()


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


def test_embed_keeps_json_default_and_negotiates_checksumsummed_binary_float32(monkeypatch: pytest.MonkeyPatch) -> None:
    from python.atlas_graph_runtime import duckdb_bytea_rpc_packet_v1 as codec

    class Encoding:
        ids = [11, 12]
        attention_mask = [1, 1]
        overflowing: list[object] = []

    class Tokenizer:
        def encode_batch(self, texts):
            return [Encoding() for _ in texts]

    class Session:
        def run(self, output_names, feeds, run_options=None):
            result = np.zeros((len(feeds["input_ids"]), 768), dtype=np.float32)
            for row in range(len(result)):
                result[row, row] = 1.0
            return [result]

    pool = queue.Queue(maxsize=1)
    pool.put(Session())
    embed_globals = MODULE["embed"].__globals__
    monkeypatch.setitem(embed_globals, "_tokenizer", Tokenizer())
    monkeypatch.setitem(embed_globals, "_count_tokenizer", Tokenizer())
    monkeypatch.setitem(embed_globals, "_session_pool", pool)
    monkeypatch.setitem(embed_globals, "_artifacts", {"manifest_sha256": "a" * 64, "tokenizer_sha256": "b" * 64})
    monkeypatch.setitem(embed_globals, "_providers", ["CPUExecutionProvider"])
    monkeypatch.setitem(embed_globals, "_load_error", None)
    request = MODULE["EmbedRequest"](texts=["first query", "second query"], dims=[768])

    json_result = MODULE["embed"](request, SimpleNamespace(headers={}))
    assert isinstance(json_result, dict)
    expected = json_result["embeddings"]["768"]

    if codec._msgpack is None:
        with pytest.raises(MODULE["HTTPException"]) as exc_info:
            MODULE["embed"](request, SimpleNamespace(headers={"accept": "application/vnd.atlas.arpc;version=1"}))
        assert exc_info.value.status_code == 503
        assert exc_info.value.detail == "EG2_BINARY_RESPONSE_CODEC_UNAVAILABLE"
        return

    binary_result = MODULE["embed"](
        request,
        SimpleNamespace(headers={"accept": "application/vnd.atlas.arpc;version=1"}),
    )
    packet = codec.decode_rpc_packet_v1(binary_result.body)
    tensor = packet["embeddings"]["768"]
    assert binary_result.media_type == "application/vnd.atlas.arpc;version=1"
    assert packet["schema"] == "atlas.eg2-embed-binary-response.v1"
    assert packet["model_id"] == json_result["model_id"]
    assert packet["tokenizer_sha256"] == "b" * 64
    assert tensor["shape"] == [2, 768]
    assert tensor["byte_order"] == "little"
    assert tensor["row_order"] == "request_order"
    assert tensor["byte_length"] == 2 * 768 * 4
    assert tensor["sha256"] == hashlib.sha256(tensor["data"]).hexdigest()
    decoded = np.frombuffer(tensor["data"], dtype="<f4").reshape(2, 768)
    np.testing.assert_array_equal(decoded, np.asarray(expected, dtype=np.float32))
