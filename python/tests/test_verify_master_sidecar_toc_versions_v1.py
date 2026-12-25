from __future__ import annotations

import importlib.util
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
SCRIPT_PATH = REPO_ROOT / "scripts" / "atlas" / "verify-master-sidecar-toc-versions-v1.py"


def _load_mod():
    spec = importlib.util.spec_from_file_location("verify_master_sidecar_toc_versions_v1", SCRIPT_PATH)
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def test_version_pin_verifier_matches_valid_pins_and_flags_drift() -> None:
    mod = _load_mod()

    def fake_pg():
        return True, {
            "server_version": "18.4 (Debian 18.4-1.pgdg12+1)",
            "extensions": {"vector": "0.8.3", "pg_search": "0.25.1", "pg_trgm": "1.6"},
        }

    def fake_http(url: str):
        if ":6333" in url:
            return True, {"version": "1.20.2", "commit": "23065a0b"}
        if ":8094" in url:
            return True, {"model": "onnx-community/embeddinggemma2-q8", "onnxruntime_version": "1.27.0"}
        if ":8095" in url:
            return True, {"status": "ok"}
        if ":8098" in url:
            return True, {"cudaAvailable": True, "torchAvailable": False, "executionOnly": True}
        return False, "Connection refused"

    res = mod.verify_master_sidecar_toc_v1(http_get=fake_http, pg_probe=fake_pg)
    assert res["handwrittenIndexExists"] is True
    assert res["allReachablePinsMatched"] is True
    assert res["mismatchCount"] == 0
    statuses = {r["id"]: r["status"] for r in res["results"]}
    assert statuses["postgres-18"] == "MATCH"
    assert statuses["qdrant-v1-20-2"] == "MATCH"
    assert statuses["eg2-cpu-onnx-8094"] == "MATCH"
    assert statuses["gpu-rapids-8098"] == "MATCH"
    assert statuses["eg2-rtx-18094"] == "DOWN_UNVERIFIED"
    assert res["writesPerformed"] is False

    # Drift detection: Qdrant mismatch must fail closed as MISMATCH
    bad = mod.evaluate_pin_against_probe("qdrant-v1-20-2", "Qdrant v1.20.2", True, {"version": "1.19.0"})
    assert bad["status"] == "MISMATCH"
