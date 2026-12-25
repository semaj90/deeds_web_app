#!/usr/bin/env python3
"""Read-only live version-pin verifier for `.okf/corpora/master-sidecar-toc-v1.yaml`.

Checks running local services (:5434 PG18, :6333 Qdrant, :8094 EG2 CPU ONNX,
:8095 NLP/OAK, :8098 GPU RAPIDS HTTP, plus operator-started :18094, :8791, :8090)
against the pinned strings in `.okf/corpora/master-sidecar-toc-v1.yaml` so version pins
are actively checked rather than text-only comments.

Zero database or filesystem mutations (unless `--receipt` is explicitly passed).
"""
from __future__ import annotations

import argparse
import json
import os
import re
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Callable, Sequence

import yaml

REPO_ROOT = Path(__file__).resolve().parents[2]
TOC_YAML_PATH = REPO_ROOT / ".okf" / "corpora" / "master-sidecar-toc-v1.yaml"


def _http_get_json(url: str, timeout: float = 2.5) -> tuple[bool, dict[str, Any] | str]:
    try:
        with urllib.request.urlopen(url, timeout=timeout) as resp:
            body = resp.read().decode("utf-8", errors="replace")
            try:
                return True, json.loads(body)
            except json.JSONDecodeError:
                return True, body
    except Exception as exc:  # noqa: BLE001
        return False, str(exc)


def _probe_postgres_versions(dsn: str | None = None) -> tuple[bool, dict[str, Any] | str]:
    try:
        import psycopg

        conn_str = dsn or os.environ.get("DATABASE_URL") or "postgresql://legal_admin:123456@127.0.0.1:5434/legal_ai_db"
        with psycopg.connect(conn_str, connect_timeout=3, autocommit=True) as conn:
            with conn.cursor() as cur:
                cur.execute("SHOW server_version")
                server_version = str(cur.fetchone()[0])
                cur.execute("SELECT extname, extversion FROM pg_extension WHERE extname IN ('vector', 'pg_search', 'pg_trgm') ORDER BY extname")
                exts = {str(k): str(v) for k, v in cur.fetchall()}
        return True, {"server_version": server_version, "extensions": exts}
    except Exception as exc:  # noqa: BLE001
        return False, str(exc)


def evaluate_pin_against_probe(
    sidecar_id: str,
    pinned_version: str,
    probe_ok: bool,
    probe_payload: Any,
    *,
    expected_down: bool = False,
) -> dict[str, Any]:
    """Compare one sidecar pin against a live probe payload cleanly and deterministically."""
    if not probe_ok:
        return {
            "id": sidecar_id,
            "status": "DOWN_UNVERIFIED",
            "expectedDown": expected_down,
            "pinned": pinned_version,
            "observed": str(probe_payload),
        }

    if sidecar_id == "postgres-18" and isinstance(probe_payload, dict):
        sv = str(probe_payload.get("server_version") or "")
        exts = probe_payload.get("extensions") or {}
        major_minor = sv.split()[0] if sv else ""
        checks = {
            "postgresql": f"PostgreSQL {major_minor}" in pinned_version,
            "pgvector": f"pgvector {exts.get('vector', '')}" in pinned_version,
            "pg_search": f"pg_search {exts.get('pg_search', '')}" in pinned_version,
            "pg_trgm": f"pg_trgm {exts.get('pg_trgm', '')}" in pinned_version,
        }
        return {
            "id": sidecar_id,
            "status": "MATCH" if all(checks.values()) else "MISMATCH",
            "checks": checks,
            "pinned": pinned_version,
            "observed": probe_payload,
        }

    if sidecar_id == "qdrant-v1-20-2" and isinstance(probe_payload, dict):
        ver = str(probe_payload.get("version") or "")
        matched = bool(ver) and (f"v{ver}" in pinned_version or ver in pinned_version)
        return {
            "id": sidecar_id,
            "status": "MATCH" if matched else "MISMATCH",
            "pinned": pinned_version,
            "observed": {"version": ver, "commit": probe_payload.get("commit")},
        }

    if sidecar_id == "eg2-cpu-onnx-8094" and isinstance(probe_payload, dict):
        ort = str(probe_payload.get("onnxruntime_version") or probe_payload.get("ort_version") or "")
        model = str(probe_payload.get("model") or probe_payload.get("model_id") or "")
        ort_ok = (not ort) or (ort in pinned_version)
        model_ok = (not model) or (model in pinned_version) or ("embeddinggemma2" in model.lower())
        return {
            "id": sidecar_id,
            "status": "MATCH" if (ort_ok and model_ok) else "MISMATCH",
            "pinned": pinned_version,
            "observed": probe_payload,
        }

    if sidecar_id == "gpu-rapids-8098" and isinstance(probe_payload, dict):
        cuda_ok = probe_payload.get("cudaAvailable") is True
        torch_flag = probe_payload.get("torchAvailable")
        # Pin must accurately reflect torchAvailable=false when live service reports false
        pin_says_torch_false = "torchAvailable=false" in pinned_version
        matched = cuda_ok and ((torch_flag is False and pin_says_torch_false) or (torch_flag is True))
        return {
            "id": sidecar_id,
            "status": "MATCH" if matched else "MISMATCH",
            "pinned": pinned_version,
            "observed": {
                "cudaAvailable": probe_payload.get("cudaAvailable"),
                "torchAvailable": torch_flag,
                "executionOnly": probe_payload.get("executionOnly"),
            },
        }

    if sidecar_id == "nlp-oak-8095":
        return {
            "id": sidecar_id,
            "status": "REACHABLE_LIVE",
            "pinned": pinned_version,
            "observed": probe_payload,
        }

    return {
        "id": sidecar_id,
        "status": "REACHABLE_LIVE",
        "pinned": pinned_version,
        "observed": probe_payload,
    }


def verify_master_sidecar_toc_v1(
    *,
    toc_path: Path = TOC_YAML_PATH,
    http_get: Callable[[str], tuple[bool, Any]] = _http_get_json,
    pg_probe: Callable[[], tuple[bool, Any]] = _probe_postgres_versions,
) -> dict[str, Any]:
    doc = yaml.safe_load(toc_path.read_text(encoding="utf-8"))
    sidecars = {row["id"]: row for row in (doc.get("sidecars") or [])}

    probe_plan: list[tuple[str, Callable[[], tuple[bool, Any]], bool]] = [
        ("postgres-18", pg_probe, False),
        ("qdrant-v1-20-2", lambda: http_get("http://127.0.0.1:6333/"), False),
        ("eg2-cpu-onnx-8094", lambda: http_get("http://127.0.0.1:8094/health"), False),
        ("nlp-oak-8095", lambda: http_get("http://127.0.0.1:8095/health"), False),
        ("gpu-rapids-8098", lambda: http_get("http://127.0.0.1:8098/health"), False),
        ("eg2-rtx-18094", lambda: http_get("http://127.0.0.1:18094/health"), True),
        ("turbovec-8791", lambda: http_get("http://127.0.0.1:8791/health"), True),
        ("llama-ornith-8090", lambda: http_get("http://127.0.0.1:8090/v1/models"), True),
    ]

    results = []
    for sid, fn, expected_down in probe_plan:
        if sid not in sidecars:
            continue
        ok, payload = fn()
        results.append(
            evaluate_pin_against_probe(
                sid,
                str(sidecars[sid].get("pinned_version") or ""),
                ok,
                payload,
                expected_down=expected_down,
            )
        )

    mismatches = [r["id"] for r in results if r["status"] == "MISMATCH"]
    handwritten = doc.get("handwritten_index_doc")
    handwritten_exists = bool(handwritten and (REPO_ROOT / handwritten).exists())

    return {
        "schema": "atlas.master-sidecar-toc-version-verification.v1",
        "tocPath": str(toc_path.relative_to(REPO_ROOT)).replace("\\", "/") if toc_path.is_relative_to(REPO_ROOT) else str(toc_path),
        "handwrittenIndexDoc": handwritten,
        "handwrittenIndexExists": handwritten_exists,
        "mismatchCount": len(mismatches),
        "mismatches": mismatches,
        "allReachablePinsMatched": len(mismatches) == 0,
        "results": results,
        "canonicalAuthority": False,
        "writesPerformed": False,
    }


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Verify pinned sidecar versions in master-sidecar-toc-v1.yaml against live services.")
    parser.add_argument("--receipt", type=Path, default=None)
    args = parser.parse_args(argv)
    report = verify_master_sidecar_toc_v1()
    if args.receipt is not None:
        args.receipt.parent.mkdir(parents=True, exist_ok=True)
        args.receipt.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    summary = {
        "schema": report["schema"],
        "handwrittenIndexDoc": report["handwrittenIndexDoc"],
        "handwrittenIndexExists": report["handwrittenIndexExists"],
        "allReachablePinsMatched": report["allReachablePinsMatched"],
        "mismatches": report["mismatches"],
        "statuses": {r["id"]: r["status"] for r in report["results"]},
        "writesPerformed": report["writesPerformed"],
    }
    print(json.dumps(summary, indent=2))
    return 0 if report["allReachablePinsMatched"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
