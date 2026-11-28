"""Structured Python Warning Capture & `pip check` Drift Logger (v1).

Read-only diagnostic helper to log, classify, and deduplicate runtime Python warnings
and `pip check` dependency pin conflicts without mutating installed environments.
"""

from __future__ import annotations

from contextlib import contextmanager
import re
from typing import Any, Iterator
import warnings

_PIP_CONFLICT_RE = re.compile(
    r"^(?P<pkg>[A-Za-z0-9_.\-]+)\s+(?P<ver>[^\s]+)\s+has requirement\s+(?P<req>.+?),\s+but you have\s+(?P<have>.+?)\.$"
)
_INVALID_DIST_RE = re.compile(r"Ignoring invalid distribution\s+(?P<dist>[^\s]+)\s+\((?P<path>[^)]+)\)")


def classify_warning_record_v1(
    category_name: str,
    message_text: str,
    filename: str,
) -> tuple[str, str]:
    """Classifies a Python warning and recommends a safe non-destructive action."""
    low_msg = message_text.lower()
    low_file = filename.lower()

    if "python_multipart" in low_msg or ("starlette" in low_file and "multipart" in low_msg):
        return (
            "OUTDATED_PACKAGE_DEPRECATION",
            "fastapi 0.104.1 / starlette is behind uvicorn/anyio; upgrade fastapi/starlette only inside an isolated venv if needed.",
        )
    if "swigpy" in low_msg or "swigvarlink" in low_msg:
        return (
            "NATIVE_SWIG_PY313_ABI_NOTICE",
            "Informational SWIG C-extension notice on Python 3.13; no action needed.",
        )
    if "sparse csr tensor support is in beta state" in low_msg or "sparsecsrtensorimpl" in low_file:
        return (
            "PYTORCH_CSR_BETA_NOTICE",
            "Informational PyTorch C++ ATen notice on torch.sparse_csr_tensor; expected and non-fatal.",
        )
    if "legacy torchscript-based onnx export" in low_msg or "dynamo=true" in low_msg:
        return (
            "TORCH_ONNX_DEPRECATION",
            "Use torch.onnx.export(..., dynamo=True, dynamic_shapes=...) with onnxscript.",
        )
    return (
        "GENERAL_WARNING",
        f"Review {category_name} from {filename} if it affects your target lane.",
    )


@contextmanager
def capture_and_structure_warnings_v1() -> Iterator[dict[str, Any]]:
    """Captures warnings in a block and populates deduplicated structured records on exit."""
    report: dict[str, Any] = {
        "schema": "atlas.python-warning-capture.v1",
        "totalCaptured": 0,
        "uniqueCount": 0,
        "warnings": [],
    }
    with warnings.catch_warnings(record=True) as caught:
        warnings.simplefilter("always")
        try:
            yield report
        finally:
            dedup: dict[tuple[str, str, str, int], dict[str, Any]] = {}
            for w in caught:
                cat_name = getattr(w.category, "__name__", str(w.category))
                msg = str(w.message).strip()
                fname = str(w.filename)
                lineno = int(w.lineno)
                key = (cat_name, msg, fname, lineno)
                if key not in dedup:
                    classification, action = classify_warning_record_v1(cat_name, msg, fname)
                    dedup[key] = {
                        "category": cat_name,
                        "classification": classification,
                        "message": msg,
                        "filename": fname,
                        "lineno": lineno,
                        "count": 1,
                        "recommendedAction": action,
                    }
                else:
                    dedup[key]["count"] += 1
            items = sorted(dedup.values(), key=lambda r: (-r["count"], r["classification"], r["filename"]))
            report["totalCaptured"] = len(caught)
            report["uniqueCount"] = len(items)
            report["warnings"] = items


def parse_pip_check_output_v1(stdout: str, stderr: str = "") -> dict[str, Any]:
    """Parses `pip check` stdout/stderr into structured conflict and invalid-dist lists."""
    conflicts: list[dict[str, str]] = []
    invalid_dists: list[dict[str, str]] = []
    other_lines: list[str] = []

    for raw_line in (stdout + "\n" + stderr).splitlines():
        line = raw_line.strip()
        if not line or line == "No broken requirements found.":
            continue
        m_inv = _INVALID_DIST_RE.search(line)
        if m_inv:
            invalid_dists.append({"distribution": m_inv.group("dist"), "sitePackages": m_inv.group("path")})
            continue
        m_conf = _PIP_CONFLICT_RE.match(line)
        if m_conf:
            conflicts.append({
                "package": m_conf.group("pkg"),
                "installedVersion": m_conf.group("ver"),
                "requirement": m_conf.group("req").strip(),
                "conflictingInstalled": m_conf.group("have").strip(),
            })
            continue
        other_lines.append(line)

    return {
        "schema": "atlas.pip-check-parse.v1",
        "conflictCount": len(conflicts),
        "invalidDistributionCount": len(invalid_dists),
        "conflicts": conflicts,
        "invalidDistributions": invalid_dists,
        "otherNotices": other_lines,
    }
