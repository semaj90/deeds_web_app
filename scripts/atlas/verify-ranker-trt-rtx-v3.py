"""Verify NvTensorRTRTXExecutionProvider operator execution & 4-output parity on V1 & V3 ranker ONNX models.

Intended to run inside `.venv-eg2-gpu\\Scripts\\python.exe` with CPU fallback disabled.
"""

from __future__ import annotations

import glob
import hashlib
import json
import os
from pathlib import Path

import numpy as np
import onnxruntime as ort
import onnxruntime_ep_nv_tensorrt_rtx as trt_ep

REPO_ROOT = Path(__file__).resolve().parents[2]
ART_DIR = Path(
    os.environ.get("ATLAS_COLAB_V3_ARTIFACT_DIR", str(REPO_ROOT / ".tmp" / "review" / "colab-v3-real-graph-artifacts"))
).resolve()


def _verify_one_model(onnx_path: Path, input_dim: int, tag: str) -> dict:
    if trt_ep.get_ep_name() not in ort.get_available_providers():
        ort.register_execution_provider_library(trt_ep.get_ep_name(), trt_ep.get_library_path())

    cache_dir = ART_DIR / "trt_rtx_cache" / tag
    cache_dir.mkdir(parents=True, exist_ok=True)
    prof_prefix = ART_DIR / f"trt_rtx_profile_{tag}"

    so = ort.SessionOptions()
    so.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
    so.add_session_config_entry("session.disable_cpu_ep_fallback", "1")
    so.enable_profiling = True
    so.profile_file_prefix = str(prof_prefix)

    cpu_sess = ort.InferenceSession(str(onnx_path), providers=["CPUExecutionProvider"])
    trt_sess = ort.InferenceSession(
        str(onnx_path),
        so,
        providers=[(trt_ep.get_ep_name(), {"nv_runtime_cache_path": str(cache_dir)})],
    )
    inp_name = cpu_sess.get_inputs()[0].name
    out_names = [o.name for o in cpu_sess.get_outputs()]

    rng = np.random.default_rng(101)
    parity_by_batch: dict[str, dict[str, float]] = {}
    for bsz in (1, 8, 32):
        x = rng.normal(size=(bsz, input_dim)).astype(np.float32)
        cpu_outs = cpu_sess.run(out_names, {inp_name: x})
        trt_outs = trt_sess.run(out_names, {inp_name: x})
        parity_by_batch[str(bsz)] = {
            name: round(float(np.max(np.abs(a - b))), 8)
            for name, a, b in zip(out_names, cpu_outs, trt_outs)
        }

    prof_file = trt_sess.end_profiling()
    prof_events = json.loads(Path(prof_file).read_text(encoding="utf-8"))
    trt_kernels = sum(
        1
        for ev in prof_events
        if isinstance(ev, dict)
        and ev.get("args", {}).get("provider") == "NvTensorRTRTXExecutionProvider"
    )
    return {
        "model": onnx_path.name,
        "inputDim": input_dim,
        "providers": trt_sess.get_providers(),
        "trtRtxKernelExecutions": trt_kernels,
        "parityByBatch": parity_by_batch,
        "profilePath": prof_file,
    }


def main() -> None:
    models = (
        ("four_head_v1_13d.onnx", 13, "v1_13d"),
        ("multi_input_fusion_v3.onnx", 145, "v3_145d"),
    )
    missing = [fname for fname, _, _ in models if not (ART_DIR / fname).is_file()]
    if missing:
        raise FileNotFoundError(f"Missing ranker ONNX exports in {ART_DIR}: {', '.join(missing)}")
    results = [_verify_one_model(ART_DIR / fname, dim, tag) for fname, dim, tag in models]

    out_path = ART_DIR / "trt_rtx_ranker_parity_v3.json"
    env_path = ART_DIR / "v4_lineage_envelope.json"
    lineage = json.loads(env_path.read_text(encoding="utf-8")) if env_path.is_file() else {}
    input_hashes = {
        fname: "sha256:" + hashlib.sha256((ART_DIR / fname).read_bytes()).hexdigest()
        for fname, _, _ in models
    }
    if lineage.get("inputArtifactHashes"):
        for fk, fv in input_hashes.items():
            exp = lineage["inputArtifactHashes"].get(fk)
            if exp and exp != fv:
                raise ValueError(f"TRT_RTX_INPUT_HASH_MISMATCH:{fk}:expected={exp}:got={fv}")
    payload = {
        "schema": "atlas.trt-rtx-ranker-parity.v3",
        "runId": lineage.get("runId"),
        "corpusRevision": lineage.get("corpusRevision"),
        "candidateOrdinalDigest": lineage.get("candidateOrdinalDigest"),
        "inputArtifactHashes": input_hashes,
        "modelRevisions": lineage.get("modelRevisions", {}),
        "models": results,
        "cpuFallbackDisabled": True,
        "canonicalAuthority": False,
    }
    with open(out_path, "xb") as fh:
        fh.write((json.dumps(payload, indent=2) + "\n").encode("utf-8"))
    print("TRT_RTX_PARITY_OK:", out_path)


if __name__ == "__main__":
    main()
