from __future__ import annotations

import importlib.util
from pathlib import Path
import sys

import numpy as np
import pytest

from scripts.atlas.eg2_serving_contract_v1 import (
    ALLOWED_CONTEXT_PROFILES,
    build_runtime_artifact_manifest_v1,
    normalize_and_slice_mrl_v1,
    validate_context_budget_v1,
)

REPO_ROOT = Path(__file__).resolve().parents[2]
_MANIFEST_SPEC = importlib.util.spec_from_file_location(
    "eg2_model_manifest_v1", REPO_ROOT / "scripts" / "atlas" / "eg2-model-manifest-v1.py"
)
assert _MANIFEST_SPEC and _MANIFEST_SPEC.loader
_MANIFEST_MOD = importlib.util.module_from_spec(_MANIFEST_SPEC)
_MANIFEST_SPEC.loader.exec_module(_MANIFEST_MOD)
build_eg2_model_manifest_v1 = _MANIFEST_MOD.build_eg2_model_manifest_v1


def test_context_profiles_and_budget_validation() -> None:
    for prof in ALLOWED_CONTEXT_PROFILES:
        res = validate_context_budget_v1([10, prof], max_tokens=prof, reject_over_context=True)
        assert res["effectiveWidth"] == prof
        assert res["truncatedCount"] == 0

    with pytest.raises(ValueError, match="OVER_CONTEXT_INPUTS"):
        validate_context_budget_v1([100, 600], max_tokens=512, reject_over_context=True)

    trunc = validate_context_budget_v1([100, 600], max_tokens=512, reject_over_context=False)
    assert trunc["truncatedCount"] == 1
    assert trunc["overContextIndices"] == [1]

    with pytest.raises(ValueError, match="PADDED_TOKEN_BUDGET_EXCEEDED"):
        validate_context_budget_v1([10, 500], max_tokens=512, reject_over_context=True, max_padded_tokens=900)


def test_mrl_normalization_and_bad_vector_rejection() -> None:
    rng = np.random.default_rng(7)
    x = rng.normal(size=(4, 768)).astype(np.float32)
    out = normalize_and_slice_mrl_v1(x, [768, 512, 256, 128])
    for d in (768, 512, 256, 128):
        norms = np.linalg.norm(out[str(d)], axis=1)
        assert np.allclose(norms, 1.0, atol=1e-5)

    bad_nan = x.copy()
    bad_nan[0, 10] = np.nan
    with pytest.raises(ValueError, match="NON_FINITE_EMBEDDING_VALUES"):
        normalize_and_slice_mrl_v1(bad_nan, [768])

    bad_zero = x.copy()
    bad_zero[1, :] = 0.0
    with pytest.raises(ValueError, match="ZERO_NORM_EMBEDDING_VECTOR"):
        normalize_and_slice_mrl_v1(bad_zero, [768])


def test_eg2_model_manifest_inventory(tmp_path: Path) -> None:
    (tmp_path / "onnx").mkdir()
    (tmp_path / "tokenizer.json").write_text("{}", encoding="utf-8")
    (tmp_path / "onnx" / "model_quantized.onnx_data").write_bytes(b"weights")
    manifest = build_eg2_model_manifest_v1(tmp_path, revision="test-rev")
    assert manifest["schema"] == "atlas.eg2-model-manifest.v1"
    assert manifest["canonicalAuthority"] is False
    assert manifest["writesPerformed"] is False
    assert manifest["artifacts"]["tokenizer.json"]["present"] is True
    assert manifest["artifacts"]["onnx/model_quantized.onnx_data"]["present"] is True
    assert manifest["artifacts"]["onnx/model_quantized.onnx"]["present"] is False
    assert manifest["status"] == "ARTIFACT_SET_INCOMPLETE"
    assert manifest["artifactIdentitySha256"].startswith("sha256:")
    assert "onnx/model_quantized.onnx" in manifest["missingFiles"]


def test_runtime_manifest_binds_weights_tokenizer_processor_and_engine(tmp_path: Path) -> None:
    model_root = tmp_path / "model"
    graph = model_root / "onnx" / "model.onnx"
    tokenizer = model_root / "tokenizer.json"
    weights = graph.with_name(graph.name + "_data")
    processor = model_root / "processor_config.json"
    engine = graph.parent / "model.engine"
    graph.parent.mkdir(parents=True)
    graph.write_bytes(b"graph-v1")
    weights.write_bytes(b"weights-v1")
    tokenizer.write_bytes(b"tokenizer-v1")
    processor.write_bytes(b"processor-v1")
    engine.write_bytes(b"engine-v1")

    kwargs = {
        "model_root": model_root,
        "model_file": graph,
        "tokenizer_file": tokenizer,
        "worker_source_file": model_root / "worker.py",
        "engine_files": [engine],
    }
    kwargs["worker_source_file"].write_bytes(b"worker-v1")
    first = build_runtime_artifact_manifest_v1(**kwargs)
    second = build_runtime_artifact_manifest_v1(**kwargs)
    assert first["manifest_sha256"] == second["manifest_sha256"]
    assert first["external_data_sha256"]
    assert first["worker_source_sha256"]
    assert first["processor_config_sha256"]
    assert first["engines"][0]["name"] == "model.engine"
    assert first["engines"][0]["sha256"] == next(
        entry["sha256"] for entry in first["files"] if entry["role"] == "execution_engine"
    )
    assert first["canonical_authority"] is False
    assert first["writes_performed"] is False

    weights.write_bytes(b"weights-v2")
    changed = build_runtime_artifact_manifest_v1(**kwargs)
    assert changed["manifest_sha256"] != first["manifest_sha256"]
    worker_sha_before = changed["worker_source_sha256"]
    kwargs["worker_source_file"].write_bytes(b"worker-v2")
    worker_changed = build_runtime_artifact_manifest_v1(**kwargs)
    assert worker_changed["worker_source_sha256"] != worker_sha_before
    assert worker_changed["manifest_sha256"] != changed["manifest_sha256"]


def test_runtime_manifest_rejects_missing_required_artifact(tmp_path: Path) -> None:
    with pytest.raises(ValueError, match="RUNTIME_ARTIFACT_REQUIRED:missing.onnx"):
        build_runtime_artifact_manifest_v1(
            model_root=tmp_path,
            model_file=tmp_path / "missing.onnx",
            tokenizer_file=tmp_path / "tokenizer.json",
            worker_source_file=tmp_path / "worker.py",
        )
