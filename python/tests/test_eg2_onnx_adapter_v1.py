from __future__ import annotations

import sys
import hashlib
import json
import urllib.request
from pathlib import Path
from unittest.mock import patch

import pytest

PYTHON_ROOT = Path(__file__).resolve().parents[1]
if str(PYTHON_ROOT) not in sys.path:
    sys.path.insert(0, str(PYTHON_ROOT))

from atlas_graph_runtime.eg2_onnx_adapter_v1 import (
    source_token_spans_v1,
    DEFAULT_EG2_ONNX_DIR,
    EG2_ONNX_ALLOWED_DIMS,
    Eg2OnnxClientV1,
    chunk_text_by_tokens,
    inspect_eg2_onnx_artifacts,
)


def _onnx_server_up() -> bool:
    try:
        with urllib.request.urlopen("http://127.0.0.1:8094/health", timeout=2.0) as resp:
            return resp.status == 200
    except Exception:
        return False


def test_eg2_onnx_artifacts_and_token_chunking() -> None:
    report = inspect_eg2_onnx_artifacts(DEFAULT_EG2_ONNX_DIR)
    assert report.text_encoder_present is True
    assert report.vision_encoder_present is True
    assert report.audio_encoder_present is True
    assert report.tokenizer_present is True
    assert "EmbeddingGemma2Model" in report.architectures
    assert report.prompts_count >= 10

    long_code = "export async function verifySession(token: string) { return token.length > 0; }\n" * 60
    chunks = chunk_text_by_tokens(long_code, max_tokens=128, overlap_tokens=16)
    assert len(chunks) >= 2


def test_embed_pins_server_artifact_and_worker_and_verifies_input_hashes() -> None:
    from atlas_graph_runtime import eg2_onnx_adapter_v1 as adapter

    captured: dict[str, object] = {}

    class FakeResponse:
        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def read(self) -> bytes:
            request_texts = captured["payload"]["texts"]
            return json.dumps({
                "model_id": "fixture-eg2",
                "instance_id": "worker-123",
                "artifact_manifest_sha256": "a" * 64,
                "tokenizer_sha256": "b" * 64,
                "input_sha256": [hashlib.sha256(text.encode("utf-8")).hexdigest() for text in request_texts],
                "count": 1,
                "dims": [768],
                "truncated_count": 0,
                "execution_providers": ["CPUExecutionProvider"],
                "elapsed_ms": 1.25,
                "embeddings": {"768": [[1.0] + [0.0] * 767]},
            }).encode("utf-8")

    def fake_urlopen(request, timeout):
        del timeout
        captured["payload"] = json.loads(request.data.decode("utf-8"))
        return FakeResponse()

    client = Eg2OnnxClientV1()
    client._prompts = {"Document": "title: none | text: "}
    with patch.object(adapter.urllib.request, "urlopen", side_effect=fake_urlopen):
        result = client.embed(
            ["doc"],
            dim=768,
            task_prompt_name="Document",
            expected_artifact_manifest_sha256="a" * 64,
            expected_instance_id="worker-123",
        )

    assert captured["payload"] == {
        "texts": ["title: none | text: doc"],
        "dims": [768],
        "expected_artifact_manifest_sha256": "a" * 64,
        "expected_instance_id": "worker-123",
    }
    assert result.artifact_manifest_sha256 == "a" * 64
    assert result.tokenizer_sha256 == "b" * 64
    assert result.instance_id == "worker-123"
    assert result.execution_providers == ("CPUExecutionProvider",)
    assert result.truncated_count == 0
    assert result.input_sha256 == (hashlib.sha256(b"title: none | text: doc").hexdigest(),)


@pytest.mark.skipif(not _onnx_server_up(), reason="Live :8094 ONNX EG2 server not reachable")
def test_live_eg2_onnx_server_mrl_dims() -> None:
    client = Eg2OnnxClientV1()
    health = client.health()
    assert health["status"] == "ok"
    assert health["load_error"] is None
    assert health["native_dim"] == 768
    artifacts = health.get("artifacts") or {}
    artifact_digest = health.get("artifact_manifest_sha256")
    tokenizer_digest = artifacts.get("tokenizer_sha256")
    instance_id = health.get("instance_id")
    if not artifact_digest or not tokenizer_digest or not instance_id:
        pytest.skip("Live :8094 worker lacks artifact, tokenizer, or instance pin metadata")

    for dim in EG2_ONNX_ALLOWED_DIMS:
        res = client.embed(
            ["export async function handleAuthLogin(sessionId: string) { return db.select().from(users); }"],
            dim=dim,
            task_prompt_name="CodeRetrieval",
            expected_artifact_manifest_sha256=artifact_digest,
            expected_instance_id=instance_id,
        )
        assert res.dimensions == dim
        assert res.encoder_profile == f"eg2-onnx-q8-mrl-{dim}"
        assert res.all_finite is True
        assert res.all_normalized is True
        assert len(res.vectors) == 1
        assert len(res.vectors[0]) == dim
        assert res.artifact_manifest_sha256 == artifact_digest
        assert res.tokenizer_sha256 == tokenizer_digest
        assert res.instance_id == instance_id
        assert res.truncated_count == 0
def test_source_token_spans_preserve_unicode_and_budget():
    from atlas_graph_runtime.eg2_onnx_adapter_v1 import (
        DEFAULT_EG2_ONNX_DIR, _load_cached_tokenizer, load_task_prompts)
    tokenizer = _load_cached_tokenizer(str(DEFAULT_EG2_ONNX_DIR / "tokenizer.json"))
    text = "Résumé 🧭 source evidence\n" * 60
    prefix = load_task_prompts()["Document"]
    spans = source_token_spans_v1(text, tokenizer, prefix=prefix, max_tokens=64, overlap_tokens=8)
    raw = text.encode()
    assert len(spans) > 1 and spans[0]["startByte"] == 0 and spans[-1]["endByte"] == len(raw)
    for span in spans:
        part = text[span["startChar"]:span["endChar"]]
        assert raw[span["startByte"]:span["endByte"]] == part.encode()
        assert len(tokenizer.encode(prefix + part.strip()).ids) <= 64
    assert all(a["endByte"] >= b["startByte"] for a, b in zip(spans, spans[1:]))
