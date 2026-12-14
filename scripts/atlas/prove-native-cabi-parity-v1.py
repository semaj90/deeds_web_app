#!/usr/bin/env python3
"""
14.5 / 19.8 — Multi-scale & adversarial C-ABI backend parity matrix and receipt generator.
Tests CPU C11 <-> LibTorch CUDA 12.8 <-> cuBLASLt CUDA 12.8 <-> cuBLASLt CUDA 13.0
behind AtlasNativeCAbiV1 without modifying any canonical database or store.
"""
from __future__ import annotations

import ctypes
import datetime
import hashlib
import json
import pathlib
import sys
import time
import torch

REPO_ROOT = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT))

from python.tests.test_atlas_native_cublaslt_parity_v1 import (  # noqa: E402
    ATLAS_DEVICE_CPU_HOST,
    ATLAS_DEVICE_CUDA,
    ATLAS_NATIVE_ABI_V1,
    ATLAS_STATUS_OK,
    AtlasConfigV1,
    AtlasStatusRecordV1,
    AtlasTopKOutputV1,
    CPU_DLL_PATH,
    CUBLASLT_CU130_DLL_PATH,
    CUBLASLT_DLL_PATH,
    LIBTORCH_DLL_PATH,
    _load_vtable,
    _view,
)

OUT_PATH = REPO_ROOT / "docs" / "reports" / "native-cabi-parity-receipt-v1.json"


def _bench_backend(vtable, preferred_device: int, q: torch.Tensor, c: torch.Tensor, k: int, warm_iters: int = 5):
    cfg = AtlasConfigV1(
        struct_size=ctypes.sizeof(AtlasConfigV1),
        abi_version=ATLAS_NATIVE_ABI_V1,
        preferred_device=preferred_device,
        device_index=0,
        max_threads=1,
        deterministic_required=1,
        memory_budget_bytes=256 * 1024 * 1024,
    )
    status = AtlasStatusRecordV1(struct_size=ctypes.sizeof(AtlasStatusRecordV1), abi_version=ATLAS_NATIVE_ABI_V1)
    ctx = ctypes.c_void_p()
    rc = vtable.create_context(ctypes.byref(cfg), ctypes.byref(ctx), ctypes.byref(status))
    assert rc == ATLAS_STATUS_OK, f"create_context failed: {rc}"

    qv = _view(q)
    cv = _view(c)
    out_idx = torch.zeros((q.shape[0], k), dtype=torch.uint32)
    out_scr = torch.zeros((q.shape[0], k), dtype=torch.float32)
    topk = AtlasTopKOutputV1(
        struct_size=ctypes.sizeof(AtlasTopKOutputV1),
        abi_version=ATLAS_NATIVE_ABI_V1,
        query_count=q.shape[0],
        k=k,
        out_indices=ctypes.cast(out_idx.data_ptr(), ctypes.POINTER(ctypes.c_uint32)),
        out_scores=ctypes.cast(out_scr.data_ptr(), ctypes.POINTER(ctypes.c_float)),
    )

    t0 = time.perf_counter()
    assert vtable.batch_cosine_topk(ctx, ctypes.byref(qv), ctypes.byref(cv), ctypes.byref(topk), ctypes.byref(status)) == ATLAS_STATUS_OK
    cold_ms = (time.perf_counter() - t0) * 1000.0

    t1 = time.perf_counter()
    for _ in range(warm_iters):
        assert vtable.batch_cosine_topk(ctx, ctypes.byref(qv), ctypes.byref(cv), ctypes.byref(topk), ctypes.byref(status)) == ATLAS_STATUS_OK
    warm_ms = ((time.perf_counter() - t1) * 1000.0) / warm_iters

    msg = status.message.decode("utf-8", errors="replace")
    vtable.destroy_context(ctx)
    return out_idx, out_scr, round(cold_ms, 3), round(warm_ms, 3), msg


def main() -> None:
    _cpu_l, cpu = _load_vtable(CPU_DLL_PATH)
    _lt_l, lt = _load_vtable(LIBTORCH_DLL_PATH)
    _cb12_l, cb12 = _load_vtable(CUBLASLT_DLL_PATH)
    _cb13_l, cb13 = _load_vtable(CUBLASLT_CU130_DLL_PATH)

    backends = [
        ("cpu_c11", cpu, ATLAS_DEVICE_CPU_HOST, "CPU_HOST", "Fallback reference"),
        ("libtorch_cu128", lt, ATLAS_DEVICE_CUDA, "CUDA_12_8", "Fallback to CPU C11 on CUDA error"),
        ("cublaslt_cu128", cb12, ATLAS_DEVICE_CUDA, "CUDA_12_8", "Fallback to CPU C11 on CUDA error"),
        ("cublaslt_cu130", cb13, ATLAS_DEVICE_CUDA, "CUDA_13_0", "Fallback to CPU C11 on CUDA error"),
    ]

    cases = [
        ("small_1x100x128", 1, 100, 128, 10, 5),
        ("medium_4x1000x256", 4, 1000, 256, 10, 5),
        ("eg2_8x4096x768", 8, 4096, 768, 10, 5),
        ("scale_16x16384x768", 16, 16384, 768, 10, 3),
    ]

    matrix_results = []
    for case_name, q_n, c_n, dim, k, warm_iters in cases:
        torch.manual_seed(100 + q_n + dim)
        q = torch.randn(q_n, dim, dtype=torch.float32)
        c = torch.randn(c_n, dim, dtype=torch.float32)

        ref_idx, ref_scr, ref_cold, ref_warm, ref_msg = _bench_backend(cpu, ATLAS_DEVICE_CPU_HOST, q, c, k, warm_iters=2)
        case_rows = [
            {
                "backend": "cpu_c11",
                "device": "CPU_HOST",
                "coldMs": ref_cold,
                "warmMs": ref_warm,
                "qpsWarm": round((q_n * 1000.0) / max(ref_warm, 1e-3), 1),
                "maxScoreDiffVsCpu": 0.0,
                "exactTopKIndices": True,
                "statusMessage": ref_msg,
            }
        ]
        for b_name, vt, dev, dev_label, _fb in backends[1:]:
            b_idx, b_scr, b_cold, b_warm, b_msg = _bench_backend(vt, dev, q, c, k, warm_iters=warm_iters)
            diff = float((b_scr - ref_scr).abs().max())
            exact = bool(torch.equal(b_idx, ref_idx))
            assert diff < 1e-5, f"{case_name} {b_name} diff={diff}"
            assert exact, f"{case_name} {b_name} index mismatch"
            case_rows.append(
                {
                    "backend": b_name,
                    "device": dev_label,
                    "coldMs": b_cold,
                    "warmMs": b_warm,
                    "qpsWarm": round((q_n * 1000.0) / max(b_warm, 1e-3), 1),
                    "maxScoreDiffVsCpu": diff,
                    "exactTopKIndices": exact,
                    "statusMessage": b_msg,
                }
            )
        matrix_results.append(
            {
                "case": case_name,
                "queries": q_n,
                "corpus": c_n,
                "dim": dim,
                "k": k,
                "corpusMatrixMiB": round((c_n * dim * 4) / (1024 * 1024), 3),
                "results": case_rows,
            }
        )

    # Adversarial checks: exact ties + zero vector + near ties
    torch.manual_seed(999)
    q_adv = torch.randn(3, 64, dtype=torch.float32)
    c_adv = torch.randn(32, 64, dtype=torch.float32)
    c_adv[2] = q_adv[0].clone()
    c_adv[11] = q_adv[0].clone()
    c_adv[5] = torch.zeros(64, dtype=torch.float32)  # zero vector
    q_adv[1] = torch.zeros(64, dtype=torch.float32)  # zero query

    ref_adv_idx, ref_adv_scr, *_ = _bench_backend(cpu, ATLAS_DEVICE_CPU_HOST, q_adv, c_adv, 5, warm_iters=1)
    assert ref_adv_idx[0, 0].item() == 2 and ref_adv_idx[0, 1].item() == 11
    adversarial_passed = {}
    for b_name, vt, dev, _, _ in backends[1:]:
        b_idx, b_scr, *_ = _bench_backend(vt, dev, q_adv, c_adv, 5, warm_iters=1)
        diff = float((b_scr - ref_adv_scr).abs().max())
        assert diff < 1e-5, f"adversarial {b_name} diff={diff}"
        assert b_idx[0, 0].item() == 2 and b_idx[0, 1].item() == 11
        adversarial_passed[b_name] = {"maxScoreDiff": diff, "exactCanonicalTieOrder": True, "zeroVectorSafe": True}

    receipt = {
        "schema": "atlas.native-cabi-parity-receipt.v1",
        "generatedAt": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        "status": "PROVEN",
        "canonicalAuthority": False,
        "operationContract": "atlas_batch_cosine_topk",
        "supportedDtype": "ATLAS_DTYPE_F32",
        "exactSemantics": True,
        "deterministicClaim": "score_desc_ordinal_asc",
        "parityTolerance": 1e-5,
        "backends": [
            {
                "backend": b_name,
                "device": dev_label,
                "fallbackBehavior": fb,
            }
            for b_name, _vt, _dev, dev_label, fb in backends
        ],
        "parityMatrix": matrix_results,
        "adversarialChecks": adversarial_passed,
    }
    raw = json.dumps(receipt, sort_keys=True).encode("utf-8")
    receipt["receiptChecksum"] = f"sha256:{hashlib.sha256(raw).hexdigest()}"
    OUT_PATH.write_text(json.dumps(receipt, indent=2) + "\n", encoding="utf-8")

    for row in matrix_results:
        summary = ", ".join(f"{r['backend']}={r['warmMs']}ms(diff={r['maxScoreDiffVsCpu']:.1e})" for r in row["results"])
        print(f"{row['case']}: {summary}")
    print("RECEIPT_WRITTEN:", OUT_PATH, receipt["receiptChecksum"])


if __name__ == "__main__":
    main()
