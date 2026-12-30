"""Wave 80 unit tests for scripts/atlas/lib/eg2_adaptive_batch_planner_v1.py."""
from __future__ import annotations

import importlib.util
import math
import time
import sys
from pathlib import Path

import pytest

MOD_PATH = Path(__file__).resolve().parents[2] / "scripts" / "atlas" / "lib" / "eg2_adaptive_batch_planner_v1.py"
SPEC = importlib.util.spec_from_file_location("eg2_adaptive_batch_planner_v1", MOD_PATH)
assert SPEC and SPEC.loader
MOD = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = MOD
SPEC.loader.exec_module(MOD)


def _binding():
    return MOD.BindingSpec(
        model_id="onnx-community/embeddinggemma2-fp32:epcontext/model_trt_ctx.onnx",
        model_revision="eg2-trt-epcontext@sha256:ca64164a",
        representation_id="semantic_768_eg2_trt_rtx_v1",
        tokenizer_sha256="sha256:4d777ef5bdc1aa36227abdfb77c3e49e7b9c892d16e1b6bda41c393504828be4",
    )


def _unit_vec(scale: float = 1.0) -> list[float]:
    val = scale / math.sqrt(768)
    return [val] * 768


def test_bucket_planning_stable_ordinals_and_quarantine():
    rows = [
        ("id-0", "a" * 300),
        ("id-1", "b" * 30),
        ("id-2", "c" * 600),  # over 512
        ("id-3", "   "),      # empty
        ("id-4", "d" * 30),
        ("id-5", "e" * 310),
    ]
    plan = MOD.plan_token_bucketed_batches(
        rows,
        count_tokens_fn=lambda texts: [len(t) for t in texts],
        binding=_binding(),
        max_batch_size=8,
        max_context_tokens=512,
        max_padded_tokens=4096,
    )
    assert plan.planned_items == 4
    assert len(plan.quarantined) == 2
    assert {q["reason"] for q in plan.quarantined} == {"OVER_CONTEXT_TOKENS", "EMPTY_TEXT"}
    flat = [item for b in plan.batches for item in b.items]
    assert [i.ordinal for i in flat] == [1, 4, 0, 5]
    assert len(plan.batches) == 2
    assert all(len(b.items) <= 8 and b.padded_tokens <= 4096 for b in plan.batches)
    assert plan.padding_ratio < 1.05


def test_max_padded_tokens_splits_batch():
    rows = [(f"r-{i}", "x" * 400) for i in range(10)]
    plan = MOD.plan_token_bucketed_batches(
        rows,
        count_tokens_fn=lambda texts: [400 for _ in texts],
        binding=_binding(),
        max_batch_size=8,
        max_context_tokens=512,
        max_padded_tokens=1600,
    )
    assert all(len(b.items) == 4 for b in plan.batches[:2])
    assert len(plan.batches[2].items) == 2


def test_rejects_duplicate_ids_and_model_drift():
    with pytest.raises(ValueError, match="EG2_DUPLICATE_ROW_ID"):
        MOD.plan_token_bucketed_batches(
            [("dup", "hello"), ("dup", "world")],
            count_tokens_fn=lambda t: [5, 5],
            binding=_binding(),
        )
    plan = MOD.plan_token_bucketed_batches(
        [("a", "hello")], count_tokens_fn=lambda t: [5], binding=_binding()
    )
    batch = plan.batches[0]
    ok = MOD.validate_embed_response(
        batch,
        {
            "model_id": "m",
            "artifact_manifest_sha256": "h",
            "count": 1,
            "truncated_indices": [],
            "embeddings": {"768": [_unit_vec()]},
        },
        expected_model_id="m",
        expected_manifest_sha256="h",
    )
    assert len(ok) == 1
    with pytest.raises(RuntimeError, match="EG2_MODEL_ID_DRIFT"):
        MOD.validate_embed_response(
            batch,
            {"model_id": "wrong", "artifact_manifest_sha256": "h", "count": 1, "embeddings": {"768": [_unit_vec()]}},
            expected_model_id="m",
            expected_manifest_sha256="h",
        )
    with pytest.raises(ValueError, match="EG2_OVER_CONTEXT_REJECTED"):
        MOD.validate_embed_response(
            batch,
            {"model_id": "m", "artifact_manifest_sha256": "h", "count": 1, "truncated_indices": [0], "embeddings": {"768": [_unit_vec()]}},
            expected_model_id="m",
            expected_manifest_sha256="h",
        )


def test_checkpoint_bitmap_and_aligned_buffer():
    bm = MOD.CheckpointBitmap(19)
    bm.mark_done(0)
    bm.mark_done(8)
    bm.mark_done(18)
    rt = MOD.CheckpointBitmap.from_hex(19, bm.to_hex())
    assert rt.done_count() == 3
    assert rt.is_done(8) and not rt.is_done(7)
    assert len(rt.pending_ordinals()) == 16

    buf = MOD.aligned_float32_buffer(8, 768, alignment=64)
    assert buf.shape == (8, 768)
    assert int(buf.ctypes.data) % 64 == 0


def test_bounded_prefetch_backpressure_and_cancel():
    produced = []

    def prep(x):
        produced.append(x)
        time.sleep(0.002)
        return x * 10

    with MOD.BoundedPrefetchPipeline(range(12), prep, max_queue_depth=3) as pipe:
        got = list(pipe)
    assert got == [i * 10 for i in range(12)]

    # Cancel stops early without hanging.
    with MOD.BoundedPrefetchPipeline(range(100), lambda x: (time.sleep(0.005), x)[1], max_queue_depth=2) as pipe:
        first = next(iter(pipe))
        assert first == 0
    assert True
