#!/usr/bin/env python3
"""ACEPKT-19: CPU-first eligible-row numerical cosine observations (13D ABI untouched).

Enforces every contract in `ACEPKT-19`:
  - Selects ONLY eligible rows before computing cosine (never substitutes zeros for
    ineligible or missing rows).
  - Performs strict finite and zero-norm checks on every query and candidate vector.
  - Emits explicit missing-value presence masks (`bit i = 1` when observation present).
  - Never modifies `ATLAS_RANK_FEATURE_NAMES_V1` (13D ABI) and adds NO centroid,
    cache, or policy flags to it.

Zero database writes; `canonicalAuthority: false`.
"""
from __future__ import annotations

import hashlib
import json
import math
from typing import Any, Mapping, Sequence

from atlas_graph_runtime.tree_node_ppr_hmm_multihead_ranker_v1 import (
    ATLAS_RANK_FEATURE_NAMES_V1,
    ATLAS_RANK_FEATURE_SCHEMA_REVISION_V1,
)

FORBIDDEN_13D_ABI_FLAG_TOKENS = (
    "centroid",
    "cache",
    "policy",
    "valkey",
    "redis",
    "bitfrost",
    "ttl",
)

ELIGIBLE_OBSERVATION_FIELDS_V1: tuple[str, ...] = (
    "cosine_similarity",
    "query_l2_norm",
    "candidate_l2_norm",
)


def assert_13d_abi_untouched_v1() -> dict[str, Any]:
    """Verify the 13D ranking ABI has exactly 13 slots and no centroid/cache/policy flags."""
    names = tuple(ATLAS_RANK_FEATURE_NAMES_V1)
    if len(names) != 13:
        raise ValueError(f"RANK_13D_ABI_DRIFT:expected=13:actual={len(names)}")
    for name in names:
        low = name.lower()
        for tok in FORBIDDEN_13D_ABI_FLAG_TOKENS:
            if tok in low:
                raise ValueError(f"RANK_13D_ABI_FORBIDDEN_FLAG:{name}:{tok}")
    return {
        "schemaRevision": ATLAS_RANK_FEATURE_SCHEMA_REVISION_V1,
        "dimensions": len(names),
        "featureNames": list(names),
        "centroidCachePolicyFlagsAbsent": True,
    }


def _check_finite_vector(vec: Sequence[float], label: str) -> tuple[list[float], float]:
    if not isinstance(vec, (list, tuple)) or len(vec) == 0:
        raise ValueError(f"{label}_EMPTY_VECTOR")
    out: list[float] = []
    sq = 0.0
    for val in vec:
        if isinstance(val, bool) or not isinstance(val, (int, float)):
            raise ValueError(f"{label}_NON_NUMERIC_ELEMENT")
        fv = float(val)
        if not math.isfinite(fv):
            raise ValueError(f"{label}_NON_FINITE_ELEMENT")
        out.append(fv)
        sq += fv * fv
    norm = math.sqrt(sq)
    if not math.isfinite(norm) or norm <= 1e-12:
        raise ValueError(f"{label}_ZERO_OR_DEGENERATE_NORM")
    return out, norm


def compute_eligible_numerical_observations_v1(
    query_vector: Sequence[float],
    rows: Sequence[Mapping[str, Any]],
    *,
    expected_dim: int | None = None,
) -> dict[str, Any]:
    """Select eligible rows (never zero-fill ineligible rows) and compute CPU-first cosine observations."""
    abi = assert_13d_abi_untouched_v1()
    q_vec, q_norm = _check_finite_vector(query_vector, "QUERY")
    dim = expected_dim if expected_dim is not None else len(q_vec)
    if len(q_vec) != dim:
        raise ValueError(f"QUERY_DIMENSION_MISMATCH:expected={dim}:actual={len(q_vec)}")

    selected_count = 0
    excluded_rows: list[dict[str, Any]] = []
    observations: list[dict[str, Any]] = []

    for row in rows:
        cid = str(row.get("canonicalId") or "")
        if not cid:
            raise ValueError("ROW_MISSING_CANONICAL_ID")

        # Strict selection BEFORE math — never coerce ineligible/missing rows into zeros.
        if row.get("eligible") is not True:
            excluded_rows.append({"canonicalId": cid, "reason": "INELIGIBLE_ROW_NOT_SELECTED"})
            continue

        raw_vec = row.get("vector")
        if raw_vec is None:
            observations.append({
                "canonicalId": cid,
                "eligible": True,
                "status": "MISSING_VECTOR_MASKED",
                "values": {k: None for k in ELIGIBLE_OBSERVATION_FIELDS_V1},
                "presenceMask": 0,
                "presenceMaskHex": "0x0",
            })
            selected_count += 1
            continue

        if len(raw_vec) != dim:
            excluded_rows.append({"canonicalId": cid, "reason": f"DIMENSION_MISMATCH:{len(raw_vec)}"})
            continue

        try:
            c_vec, c_norm = _check_finite_vector(raw_vec, "CANDIDATE")
        except ValueError as exc:
            excluded_rows.append({"canonicalId": cid, "reason": str(exc)})
            continue

        dot = sum(a * b for a, b in zip(q_vec, c_vec))
        cosine = dot / (q_norm * c_norm)
        if not math.isfinite(cosine):
            excluded_rows.append({"canonicalId": cid, "reason": "COSINE_NON_FINITE"})
            continue
        cosine = max(-1.0, min(1.0, cosine))

        selected_count += 1
        observations.append({
            "canonicalId": cid,
            "eligible": True,
            "status": "OBSERVED_CPU_FP64",
            "values": {
                "cosine_similarity": round(cosine, 8),
                "query_l2_norm": round(q_norm, 8),
                "candidate_l2_norm": round(c_norm, 8),
            },
            "presenceMask": 0b111,
            "presenceMaskHex": "0x7",
        })

    body: dict[str, Any] = {
        "schema": "atlas.acepkt19-numerical-observations.v1",
        "canonicalAuthority": False,
        "databaseWritesPerformed": False,
        "backendDispatched": "cpu_scalar_fp64",
        "dimension": dim,
        "rank13dAbi": abi,
        "inputRowCount": len(rows),
        "selectedEligibleCount": selected_count,
        "excludedCount": len(excluded_rows),
        "excludedRows": excluded_rows,
        "observations": observations,
    }
    raw = json.dumps(body, sort_keys=True, separators=(",", ":")).encode("utf-8")
    body["receiptSha256"] = f"sha256:{hashlib.sha256(raw).hexdigest()}"
    return body
