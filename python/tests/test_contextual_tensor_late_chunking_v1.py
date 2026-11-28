from __future__ import annotations

from types import SimpleNamespace

import numpy as np
import pytest
import torch
import torch.nn as nn

from python.atlas_graph_runtime.contextual_tensor_late_chunking_v1 import (
    analyze_hidden_activations_v1,
    bind_tree_node_spans_v1,
    capture_contextual_tensor_v1,
    compare_contextual_representations_v1,
    encode_tensor_representation_v1,
    pool_contextual_spans_v1,
    project_contextual_embedding_v1,
    release_tensor_resources_v1,
    resolve_token_byte_spans_v1,
)
from python.atlas_graph_runtime.snapshot_lifecycle_v1 import (
    GpuResourceLifecycleV1,
    SnapshotHandleV1,
)


class _DummyContextualModel(nn.Module):
    def __init__(self, hidden_dim: int = 16) -> None:
        super().__init__()
        self.proj = nn.Linear(8, hidden_dim)

    def forward(self, input_ids: torch.Tensor, **kwargs: object) -> SimpleNamespace:
        emb = self.proj(F_one_hot_like(input_ids))
        return SimpleNamespace(hidden_states=(emb * 0.5, emb))


def F_one_hot_like(input_ids: torch.Tensor) -> torch.Tensor:
    b, t = input_ids.shape
    out = torch.zeros((b, t, 8), dtype=torch.float32)
    out.scatter_(2, (input_ids % 8).unsqueeze(-1), 1.0)
    return out


class _FakeOrtSession:
    def __init__(self, outputs: list[str]) -> None:
        self._outputs = [SimpleNamespace(name=o) for o in outputs]

    def get_outputs(self) -> list[SimpleNamespace]:
        return self._outputs

    def get_inputs(self) -> list[SimpleNamespace]:
        return [
            SimpleNamespace(name="input_ids", shape=["b", "t"]),
            SimpleNamespace(name="attention_mask", shape=["b", "t"]),
        ]

    def run(self, names: list[str], feeds: dict[str, object]) -> list[np.ndarray]:
        ids = np.asarray(feeds["input_ids"])
        b, t = ids.shape
        return [np.ones((b, t, 768), dtype=np.float32), np.ones((b, 768), dtype=np.float32)][: len(names)]


def test_capture_and_utf8_span_binding_and_late_chunk_pooling() -> None:
    bad_sess = _FakeOrtSession(["sentence_embedding"])
    with pytest.raises(ValueError, match="CONTEXTUAL_OUTPUT_NOT_DECLARED"):
        capture_contextual_tensor_v1(
            mode="onnx_eg2",
            onnx_session=bad_sess,
            input_ids=np.array([[1, 2, 3]]),
            attention_mask=np.array([[1, 1, 1]]),
        )

    cap = capture_contextual_tensor_v1(
        mode="pytorch_module",
        pytorch_module=_DummyContextualModel(16),
        pytorch_inputs={"input_ids": torch.tensor([[1, 2, 3, 4]])},
    )
    assert cap["shape"] == [1, 4, 16]

    src = "fn α() { return 1; }"
    # Multibyte 'α' is 2 UTF-8 bytes
    byte_spans = resolve_token_byte_spans_v1(src, [(0, 2), (3, 4), (9, 15)])
    assert byte_spans[1] == (3, 5)
    assert byte_spans[2] == (10, 16)

    bound = bind_tree_node_spans_v1(
        byte_spans,
        [{"tree_node_id": "tn_alpha", "symbol_id": "sym_alpha", "node_type": "fn", "byte_start": 3, "byte_end": 16}],
    )
    assert bound[0]["token_indices"] == [1, 2]

    hidden = np.random.default_rng(7).normal(size=(3, 768)).astype(np.float32)
    pooled = pool_contextual_spans_v1(hidden, bound, attention_mask_1d=[1, 1, 1])
    assert pooled["embeddings"].shape == (1, 768)
    assert np.isclose(np.linalg.norm(pooled["embeddings"][0]), 1.0, atol=1e-5)


def test_projection_distillation_diagnostics_aqfb_and_resource_release() -> None:
    rng = np.random.default_rng(42)
    teacher = rng.normal(size=(12, 768)).astype(np.float32)
    teacher /= np.linalg.norm(teacher, axis=1, keepdims=True)
    ctx = teacher + 0.1 * rng.normal(size=(12, 768)).astype(np.float32)

    proj = project_contextual_embedding_v1(ctx, teacher, domain_labels=[i % 3 for i in range(12)], epochs=25)
    assert proj["finalLoss"] < proj["initialLoss"]
    assert proj["promotionEligible"] is False
    assert proj["canonicalAuthority"] is False

    parity = compare_contextual_representations_v1(proj["projected768"], teacher, top_k=3)
    assert parity["mrlCosine"]["768"]["mean"] > 0.85
    assert parity["compatibleWithCanonicalEg2"] is False

    diag = analyze_hidden_activations_v1(ctx)
    assert diag["rawTensorsPersisted"] is False
    assert diag["effectiveRank"] >= 1.0

    enc = encode_tensor_representation_v1(proj["projected768"], mrl_dim=128)
    assert enc["mrlDim"] == 128
    assert enc["aqfbMinCosine"] >= 0.95

    snap = SnapshotHandleV1(revision=1, digest="sha256:abc")
    snap.mark_validating()
    snap.mark_frozen()
    snap.mark_active()
    gpu = GpuResourceLifecycleV1("ctx_buf_1")
    gpu.allocate()
    gpu.submit_upload(1)
    gpu.complete_fence(1)
    gpu.dispatch_use(2)
    rel = release_tensor_resources_v1(snap, gpu, completed_fence=2)
    assert rel["releasedCleanly"] is True
    assert rel["gpuState"] == "FREED"
    assert rel["snapshotState"] == "RELEASED"
