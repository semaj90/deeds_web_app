"""Bounded PFB1 INT4 challenger on the pinned experimental EG2 cohort."""
from __future__ import annotations

import hashlib
import json
import os
import sys
import subprocess
import time
import zlib
from datetime import datetime, timezone
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))
from atlas_graph_runtime.pfb1_int4_cosine_reference_v1 import encode_int4_reference_v1, bind_int4_reference_v1, score_bound_int4_reference_v1
from atlas_graph_runtime.duckdb_bytea_rpc_packet_v1 import encode_rpc_packet_v1, decode_rpc_packet_v1

MATRIX = ROOT / ".tmp/atlas/pass6-eg2-cpu-2026-12-01/eg2-768-document.npy"
EXPECTED = "94179fbb0819db81d193c498578e0fb40514a30b3aa9e7e3a089eb0ec01d2311"


def digest(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for block in iter(lambda: f.read(1024 * 1024), b""):
            h.update(block)
    return h.hexdigest()


def validate_native_lanes(lanes, x, qids):
    max_error = 0.0
    backends = set()
    for qi, pair in zip(qids, lanes, strict=True):
        expected_scores = (x @ x[qi]) / (np.linalg.norm(x, axis=1) * np.linalg.norm(x[qi]))
        eligible = expected_scores.copy()
        eligible[0] = -np.inf  # same retired ordinal as the native probe
        expected_topk = set(np.argsort(-eligible, kind="stable")[:10])
        for lane in pair:
            ids = np.asarray(lane["indices"], dtype=np.int32)
            if (len(ids) != 10 or len(set(ids)) != 10 or np.any(ids < 0) or np.any(ids >= len(x))
                    or 0 in ids or lane["evaluated"] != len(x) - 1):
                raise RuntimeError("NATIVE_RETIRED_MASK_VIOLATION")
            max_error = max(max_error, float(np.max(np.abs(expected_scores[ids] - lane["scores"]))))
            # Accept boundary ties only within the numerical parity tolerance.
            if set(ids) != expected_topk:
                cutoff = float(np.sort(eligible)[-10])
                if any(float(eligible[i]) < cutoff - 2e-5 for i in ids):
                    raise RuntimeError("NATIVE_ORACLE_TOPK_MISMATCH")
            backends.add(lane["backend"])
        if pair[0]["indices"] != pair[1]["indices"]:
            raise RuntimeError("NATIVE_SCALAR_DISPATCH_TOPK_MISMATCH")
    if max_error > 2e-5:
        raise RuntimeError("NATIVE_COSINE_PARITY_FAILED")
    return {"status": "PASS", "backends": sorted(backends), "maxAbsoluteError": max_error,
              "scalarP50Ms": float(np.median([p[0]["ms"] for p in lanes])),
              "dispatchP50Ms": float(np.median([p[1]["ms"] for p in lanes])),
              "oracleTopKVerified": True, "retiredOrdinalExcluded": True,
              "avx512CosineProven": False}

def main() -> None:
    if digest(MATRIX) != EXPECTED:
        raise RuntimeError("FROZEN_EG2_MATRIX_DIGEST_MISMATCH")
    source = np.load(MATRIX, mmap_mode="r")
    if source.shape != (6524, 768):
        raise RuntimeError("FROZEN_EG2_SHAPE_MISMATCH")
    # Explicit original row ordinals, bounded to keep this CPU diagnostic small.
    ordinals = np.linspace(0, len(source) - 1, 512, dtype=np.uint32)
    x = np.asarray(source[ordinals], dtype=np.float32)
    started = time.perf_counter()
    packet, scales = encode_int4_reference_v1(x, feature_map_rev=1)
    encode_ms = (time.perf_counter() - started) * 1000
    identity = {"representation_id": "eg2-frozen-int4-diagnostic-v1", "source_revision": "sha256:" + EXPECTED,
                "ordinal_map_sha256": hashlib.sha256(ordinals.astype("<u4").tobytes()).hexdigest()}
    binding = bind_int4_reference_v1(packet, scales, feature_map_rev=1, **identity)
    qids = np.linspace(0, len(x) - 1, 16, dtype=np.int32)
    recalls, latencies, errors = [], [], []
    for qi in qids:
        q = x[qi]
        exact = (x @ q) / (np.linalg.norm(x, axis=1) * np.linalg.norm(q))
        started = time.perf_counter()
        approx = score_bound_int4_reference_v1(packet, scales, q, binding=binding, **identity)
        latencies.append((time.perf_counter() - started) * 1000)
        errors.append(float(np.max(np.abs(exact - approx))))
        exact[qi] = approx[qi] = -np.inf
        a = np.lexsort((ordinals, -exact))[:10]
        b = np.lexsort((ordinals, -approx))[:10]
        recalls.append(len(set(a) & set(b)) / 10)
    # Native float scoring is a separate lane from INT4 reconstruction.
    native = {"status": "UNAVAILABLE"}
    probe = ROOT / "scripts/atlas/probe-native-masked-cosine-stdin-v1.cjs"
    addon = ROOT / "simd-bridge/cpp/build/Release/tensorrt_bridge.node"
    if addon.is_file() or (ROOT / "simd-bridge/cpp/build-x64-cuda/Release/tensorrt_bridge.node").is_file():
        run = subprocess.run(["node", str(probe)], input=x.astype("<f4").tobytes() +
                             x[qids].astype("<f4").tobytes(), capture_output=True, timeout=30, check=True, cwd=ROOT)
        lanes = json.loads(run.stdout)
        if isinstance(lanes, dict) and lanes.get("status") == "PASS":
            native = validate_native_lanes(lanes["results"], x, qids)
            native["addonSha256"] = lanes["addonSha256"]
            native["addonPath"] = str(Path(lanes["addonPath"]).relative_to(ROOT))
            lanes = []
        elif isinstance(lanes, dict):
            native = lanes
            lanes = []
        if lanes:
            native = validate_native_lanes(lanes, x, qids)
    compression = {}
    for mode in ("none", "zlib", "lz4"):
        try:
            raw = encode_rpc_packet_v1({"pfb1": packet, "scales_le_f32": scales.astype("<f4").tobytes()},
                                       compression=mode, require_msgpack=True)
            if decode_rpc_packet_v1(raw)["pfb1"] != packet:
                raise RuntimeError("ARPC_ROUNDTRIP_MISMATCH")
            compression[mode] = {"bytes": len(raw), "status": "PASS"}
        except RuntimeError as exc:
            compression[mode] = {"status": "UNAVAILABLE", "reason": str(exc)}
    started = time.perf_counter()
    zipped = zlib.compress(packet, level=6)
    compress_ms = (time.perf_counter() - started) * 1000
    started = time.perf_counter()
    restored = zlib.decompress(zipped)
    decompress_ms = (time.perf_counter() - started) * 1000
    if restored != packet:
        raise RuntimeError("PFB1_COMPRESSION_READBACK_MISMATCH")
    report = {
        "schema": "atlas.pfb1-eg2-cpu-reference.v1", "authority": "PROPOSAL_ONLY",
        "sourceMatrixSha256": EXPECTED, "selectedOrdinalsSha256": hashlib.sha256(ordinals.astype("<u4").tobytes()).hexdigest(),
        "rows": len(x), "dimensions": x.shape[1], "queries": len(qids),
        "quantizer": "symmetric-per-row-signed-7-offset-8-v1", "featureMapRevision": 1,
        "bindingSha256": binding.binding_sha256, "scalesSha256": binding.scales_sha256,
        "packetSha256": hashlib.sha256(packet).hexdigest(),
        "fp32Bytes": x.nbytes, "pfb1Bytes": len(packet), "scaleBytes": scales.nbytes,
        "encodeMs": round(encode_ms, 3), "scoreP50Ms": float(np.percentile(latencies, 50)),
        "scoreP95Ms": float(np.percentile(latencies, 95)), "recallAt10VsFp32": float(np.mean(recalls)),
        "maxAbsoluteCosineError": max(errors), "arpc": compression, "gpuUsed": False, "canonicalWrites": 0,
        "nativeFloatCosine": native,
        "rawPfb1ZlibComparison": {"compressedBytes": len(zipped), "uncompressedBytes": len(packet),
            "compressMs": compress_ms, "decompressMs": decompress_ms, "readbackVerified": True},
        "limitations": ["Experimental observation cohort, not canonical admission.",
                        "INT4 reconstruction is NumPy; native float dispatch is measured separately when available; no judged relevance."],
    }
    out = ROOT / ".tmp/atlas" / ("pfb1-eg2-cpu-" + datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ") + ".json")
    with out.open("x", encoding="utf8") as f:
        json.dump(report, f, indent=2)
    print(json.dumps({"report": str(out), **report}, indent=2))


if __name__ == "__main__":
    main()
