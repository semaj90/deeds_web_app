"""Unit tests for POST /v1/embeddings on scripts/atlas/gemma2-onnx-embed-server-v1.py.

Stubs _embed_impl so no ONNX model or live :8094 socket is required.
"""
from __future__ import annotations

import importlib.util
import sys
from pathlib import Path

import pytest
from pydantic import ValidationError

REPO_ROOT = Path(__file__).resolve().parents[2]
SERVER_PATH = REPO_ROOT / "scripts" / "atlas" / "gemma2-onnx-embed-server-v1.py"
ATLAS_SCRIPTS_DIR = REPO_ROOT / "scripts" / "atlas"
if str(ATLAS_SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(ATLAS_SCRIPTS_DIR))


def _load_server_module():
    spec = importlib.util.spec_from_file_location("gemma2_onnx_embed_server_v1_test", SERVER_PATH)
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = mod
    spec.loader.exec_module(mod)
    return mod


def test_openai_embeddings_request_defaults_and_rejections():
    mod = _load_server_module()
    req = mod.OpenAIEmbeddingsCompatRequest(input="hello world")
    assert req.model == "google/embeddinggemma-2"
    assert req.dimensions == 768
    assert req.encoding_format == "float"
    assert req.task == "retrieval_query"

    with pytest.raises(ValidationError):
        mod.OpenAIEmbeddingsCompatRequest(input="hello", dimensions=2048)

    with pytest.raises(ValidationError):
        mod.OpenAIEmbeddingsCompatRequest(input="hello", model="text-embedding-3-small")

    with pytest.raises(ValidationError):
        mod.OpenAIEmbeddingsCompatRequest(input="   ")

    with pytest.raises(ValidationError):
        mod.OpenAIEmbeddingsCompatRequest(input=["a", "b", "c", "d", "e"])

    with pytest.raises(ValidationError):
        mod.OpenAIEmbeddingsCompatRequest(input="hello", encoding_format="base64")


def test_openai_embeddings_response_shape_and_provenance(monkeypatch):
    mod = _load_server_module()
    captured = {}

    def _fake_embed_impl(embed_req, _request, force_json=False):
        captured["texts"] = list(embed_req.texts)
        captured["dims"] = list(embed_req.dims)
        captured["force_json"] = force_json
        return {
            "embeddings": {"768": [[0.25] * 768, [0.5] * 768]},
            "token_counts": [5, 7],
            "model_id": "onnx-community/embeddinggemma2-q8:onnx/model_quantized.onnx",
            "instance_id": "test-instance",
            "artifact_manifest_sha256": "a" * 64,
            "tokenizer_sha256": "b" * 64,
            "input_sha256": ["c" * 64, "d" * 64],
            "execution_providers": ["CPUExecutionProvider"],
            "gpu_lease_id": None,
            "gpu_lease_generation": None,
            "gpu_identity": None,
        }

    monkeypatch.setattr(mod, "_embed_impl", _fake_embed_impl)
    req = mod.OpenAIEmbeddingsCompatRequest(
        model="google/embeddinggemma-2",
        input=["first query", "second query"],
        dimensions=768,
        task="code_retrieval_query",
    )
    resp = mod.openai_compatible_embeddings(req, request=None)

    assert captured["force_json"] is True
    assert captured["dims"] == [768]
    assert captured["texts"] == [
        "task: code retrieval | query: first query",
        "task: code retrieval | query: second query",
    ]
    assert resp["object"] == "list"
    assert resp["model"] == "google/embeddinggemma-2"
    assert len(resp["data"]) == 2
    assert resp["data"][0]["object"] == "embedding"
    assert resp["data"][0]["index"] == 0
    assert len(resp["data"][0]["embedding"]) == 768
    assert resp["usage"] == {"prompt_tokens": 12, "total_tokens": 12}
    assert resp["atlas"]["schema"] == "atlas.eg2-openai-embeddings-compat.v1"
    assert resp["atlas"]["canonical_authority"] is False
    assert resp["atlas"]["task"] == "code_retrieval_query"
    assert resp["atlas"]["task_source"] == "request"
