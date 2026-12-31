"""Masked 4x4x6 feature-remapping adapter (v1) for Parent Atlas retrieval & ranking.

Bridges revision-bound observations across four competing retrieval representations:
  - Lane 0: `semantic_fp32`    (canonical PG18 EG2 768-D FP32)
  - Lane 1: `compressed_turbo` (Turbo8 / TurboVec compressed retrieval & distortion)
  - Lane 2: `lexical_ast_obo`  (BM25/BM42 lexical, AST/CST spans, OBO concept tuples)
  - Lane 3: `graph_topology`   (PageRank/PPR, community_fit, som_distance, fanout, nary)

Reuses `CANONICAL_DOMAINS`, `INPUT_DIM`, and `encode_keyword_node_features_v1` from
`linked_list_keyword_domain_rnn_v1` WITHOUT modifying its 11-D v1 contract.

Key invariants:
  - Missing (`None` / `NaN`) values stay `float("nan")` with `presence_mask = 0`.
    Measured `0.0` sets `presence_mask = 1`.
  - Missing or non-finite `confidence` is preserved as missing (`mask = 0`), avoiding
    the v1 silent-zero trap at the adapter boundary.
  - Rejects `±Inf` (`REMAP_NON_FINITE`) and `bool` (`REMAP_BOOL_NOT_ALLOWED`).
  - Linear transform composition enforces pinned stage order
    (`standardize -> masked_impute -> project`) and rejects singular / rank-deficient
    matrices (`det ~ 0` / high condition number) with `REMAP_SINGULAR_MATRIX`.
  - Strictly `PROPOSAL_ONLY`: `canonicalAuthority=False`, `writesPerformed=False`.
  - Never persists hidden states, KV cache, or raw tensors.
"""

from __future__ import annotations

from hashlib import sha256
import json
import math
from typing import Any, Mapping, Sequence

import numpy as np

from atlas_graph_runtime.linked_list_keyword_domain_rnn_v1 import (
    CANONICAL_DOMAINS,
    INPUT_DIM as V1_INPUT_DIM,
    encode_keyword_node_features_v1,
)

SCHEMA = "atlas.feature-remap-4x4x6.v1"
TRANSFORM_ORDER: tuple[str, ...] = ("standardize", "masked_impute", "project")

LANES: tuple[str, ...] = (
    "semantic_fp32",
    "compressed_turbo",
    "lexical_ast_obo",
    "graph_topology",
)
FACETS: tuple[str, ...] = ("score", "density", "quality", "stability")
SLOTS_PER_FACET = 6
TENSOR_SHAPE: tuple[int, int, int] = (len(LANES), len(FACETS), SLOTS_PER_FACET)  # (4, 4, 6)
FLAT_DIM = TENSOR_SHAPE[0] * TENSOR_SHAPE[1] * TENSOR_SHAPE[2]  # 96

# Canonical slot names for lane 3 (`graph_topology`) facet 0 (`score`).
GRAPH_SCORE_SLOTS: tuple[str, ...] = (
    "community_fit",
    "som_distance",
    "graph_distance",
    "dependency_fanout",
    "nary_relation_fit",
    "pagerank_ppr",
)

# Canonical slot names for lane 0 (`semantic_fp32`) facet 0 (`score`).
SEMANTIC_FP32_SLOTS: tuple[str, ...] = (
    "cosine_fp32",
    "mrl512_cosine",
    "mrl256_cosine",
    "mrl128_cosine",
    "vector_norm",
    "input_token_ratio",
)

# Canonical slot names for lane 1 (`compressed_turbo`) facet 0 (`score`).
COMPRESSED_TURBO_SLOTS: tuple[str, ...] = (
    "turbo8_cosine",
    "turbovec_score",
    "quant_distortion_l2",
    "rank_agreement_r10",
    "candidate_expansion_ratio",
    "compression_ratio",
)

# Canonical slot names for lane 2 (`lexical_ast_obo`) facet 0 (`score`).
LEXICAL_AST_OBO_SLOTS: tuple[str, ...] = (
    "bm25_score",
    "bm42_score",
    "ast_span_coverage",
    "cst_depth_norm",
    "obo_concept_overlap",
    "confidence",
)


def _validate_scalar_or_missing(value: Any, *, field_name: str) -> tuple[float, int]:
    """Return `(value_or_nan, presence_mask)` while rejecting `bool` and `±Inf`."""
    if value is None:
        return math.nan, 0
    if isinstance(value, bool):
        raise ValueError(f"REMAP_BOOL_NOT_ALLOWED:{field_name}")
    try:
        num = float(value)
    except (TypeError, ValueError) as exc:
        raise ValueError(f"REMAP_INVALID_NUMBER:{field_name}") from exc
    if math.isnan(num):
        return math.nan, 0
    if not math.isfinite(num):
        raise ValueError(f"REMAP_NON_FINITE:{field_name}")
    return num, 1


def _canonical_json_value(v: float) -> float | None:
    return None if math.isnan(v) else round(float(v), 12)


def compute_remap_checksum_v1(
    values: np.ndarray,
    presence_mask: np.ndarray,
    *,
    revision_meta: Mapping[str, Any] | None = None,
) -> str:
    """Deterministic SHA-256 over `(values, presence_mask)` with `NaN -> None`."""
    flat_vals = [_canonical_json_value(float(x)) for x in values.reshape(-1)]
    flat_mask = [int(m) for m in presence_mask.reshape(-1)]
    payload = {
        "schema": SCHEMA,
        "shape": list(TENSOR_SHAPE),
        "transformOrder": list(TRANSFORM_ORDER),
        "values": flat_vals,
        "presenceMask": flat_mask,
        "revisionMeta": dict(sorted((revision_meta or {}).items())),
    }
    encoded = json.dumps(payload, sort_keys=True, separators=(",", ":")).encode("utf-8")
    return "sha256:" + sha256(encoded).hexdigest()


def encode_masked_4x4x6_v1(
    node: Mapping[str, Any],
    *,
    lane_observations: Mapping[str, Mapping[str, Any]] | None = None,
    revision_meta: Mapping[str, Any] | None = None,
) -> dict[str, Any]:
    """Encode a candidate node + lane observations into a masked `(4, 4, 6)` tensor.

    Missing values remain `NaN` with `presence_mask = 0`. Never silently converts
    missing `confidence` or missing graph scores into measured `0.0`.
    """
    obs = lane_observations or {}
    values = np.full(TENSOR_SHAPE, np.nan, dtype=np.float32)
    mask = np.zeros(TENSOR_SHAPE, dtype=np.uint8)

    def _fill_slots(lane_idx: int, facet_idx: int, lane_key: str, slot_names: Sequence[str]) -> None:
        src = obs.get(lane_key) or {}
        for slot_idx, name in enumerate(slot_names):
            raw = src[name] if name in src else node.get(name)
            val, present = _validate_scalar_or_missing(raw, field_name=f"{lane_key}.{name}")
            values[lane_idx, facet_idx, slot_idx] = val
            mask[lane_idx, facet_idx, slot_idx] = present

    # Facet 0: primary lane scores
    _fill_slots(0, 0, "semantic_fp32", SEMANTIC_FP32_SLOTS)
    _fill_slots(1, 0, "compressed_turbo", COMPRESSED_TURBO_SLOTS)
    _fill_slots(2, 0, "lexical_ast_obo", LEXICAL_AST_OBO_SLOTS)
    _fill_slots(3, 0, "graph_topology", GRAPH_SCORE_SLOTS)

    # Facet 1: v1 11-D keyword domain densities (first 9 domains across lanes 2 & 3,
    # keeping missing confidence explicitly masked instead of v1's silent 0.0).
    v1_vec = encode_keyword_node_features_v1(node)
    assert len(v1_vec) == V1_INPUT_DIM
    has_keywords = bool(
        node.get("keywords")
        or any(isinstance(node.get(f), str) and str(node.get(f)).strip() for f in ("feature_label", "domain_class", "summary"))
    )
    if has_keywords:
        for i in range(6):
            values[2, 1, i] = float(v1_vec[i])
            mask[2, 1, i] = 1
        for i in range(3):
            values[3, 1, i] = float(v1_vec[6 + i])
            mask[3, 1, i] = 1
        # Slot 3 in lane 3 facet 1: log_token_count from v1 encoder
        values[3, 1, 3] = float(v1_vec[10])
        mask[3, 1, 3] = 1

    # Explicitly preserve missingness for `confidence` in lane 2 facet 0 slot 5
    # (overrides nothing if already present; stays NaN/mask=0 if absent/None/NaN).
    if "confidence" in node:
        conf_val, conf_present = _validate_scalar_or_missing(node.get("confidence"), field_name="confidence")
        values[2, 0, 5] = conf_val
        mask[2, 0, 5] = conf_present

    # Facet 2 (`quality`) & Facet 3 (`stability`) optional per-lane diagnostics
    for lane_idx, lane_key in enumerate(LANES):
        src = obs.get(lane_key) or {}
        for facet_idx, facet_key in ((2, "quality"), (3, "stability")):
            seq = src.get(facet_key)
            if seq is None:
                continue
            if len(seq) > SLOTS_PER_FACET:
                raise ValueError(f"REMAP_SLOT_OVERFLOW:{lane_key}.{facet_key}:{len(seq)}>{SLOTS_PER_FACET}")
            for slot_idx, raw in enumerate(seq):
                val, present = _validate_scalar_or_missing(raw, field_name=f"{lane_key}.{facet_key}[{slot_idx}]")
                values[lane_idx, facet_idx, slot_idx] = val
                mask[lane_idx, facet_idx, slot_idx] = present

    checksum = compute_remap_checksum_v1(values, mask, revision_meta=revision_meta)
    observed_count = int(mask.sum())
    return {
        "schema": SCHEMA,
        "status": "PROPOSAL_ONLY",
        "canonicalAuthority": False,
        "writesPerformed": False,
        "shape": list(TENSOR_SHAPE),
        "flatDim": FLAT_DIM,
        "lanes": list(LANES),
        "facets": list(FACETS),
        "domains": list(CANONICAL_DOMAINS),
        "transformOrder": list(TRANSFORM_ORDER),
        "values": values,
        "presenceMask": mask,
        "observedCount": observed_count,
        "missingCount": FLAT_DIM - observed_count,
        "checksum": checksum,
        "revisionMeta": dict(sorted((revision_meta or {}).items())),
    }


def compose_linear_transforms_v1(
    matrices: Sequence[np.ndarray],
    *,
    require_invertible: bool = True,
    min_singular_value: float = 1e-6,
    max_condition_number: float = 1e6,
) -> dict[str, Any]:
    """Compose square matrices in left-applied order: `M_k @ ... @ M_1`.

    Enforces finiteness and (when `require_invertible=True`) guards against
    `det = 0` / rank-deficient matrices via SVD singular-value and condition checks.
    """
    if not matrices:
        raise ValueError("REMAP_EMPTY_TRANSFORM_LIST")
    first = np.asarray(matrices[0], dtype=np.float64)
    if first.ndim != 2 or first.shape[0] != first.shape[1]:
        raise ValueError(f"REMAP_NON_SQUARE_MATRIX:{first.shape}")
    if not np.all(np.isfinite(first)):
        raise ValueError("REMAP_NON_FINITE_MATRIX")

    combined = first.copy()
    for raw in matrices[1:]:
        mat = np.asarray(raw, dtype=np.float64)
        if mat.shape != combined.shape:
            raise ValueError(f"REMAP_SHAPE_MISMATCH:{mat.shape}!={combined.shape}")
        if not np.all(np.isfinite(mat)):
            raise ValueError("REMAP_NON_FINITE_MATRIX")
        combined = mat @ combined

    sv = np.linalg.svd(combined, compute_uv=False)
    s_min = float(sv[-1])
    s_max = float(sv[0])
    cond = math.inf if s_min <= 0.0 else s_max / s_min
    det = float(np.linalg.det(combined))
    rank = int(np.sum(sv > min_singular_value))

    if require_invertible and (
        s_min <= min_singular_value or not math.isfinite(cond) or cond > max_condition_number
    ):
        raise ValueError(
            f"REMAP_SINGULAR_MATRIX:det={det:.3e}:min_sv={s_min:.3e}:cond={cond:.3e}:rank={rank}/{combined.shape[0]}"
        )

    return {
        "matrix": combined,
        "determinant": det,
        "rank": rank,
        "fullRank": rank == combined.shape[0],
        "minSingularValue": s_min,
        "maxSingularValue": s_max,
        "conditionNumber": cond if math.isfinite(cond) else None,
    }


def apply_pinned_remap_pipeline_v1(
    values: np.ndarray,
    presence_mask: np.ndarray,
    *,
    stage_order: Sequence[str] = TRANSFORM_ORDER,
    mean: np.ndarray | None = None,
    std: np.ndarray | None = None,
    projection: np.ndarray | None = None,
    fill_value: float = 0.0,
) -> dict[str, Any]:
    """Apply `standardize -> masked_impute -> project` in strict pinned order.

    Rejects out-of-order stages and singular projection matrices. Never mutates
    the caller's input arrays.
    """
    if tuple(stage_order) != TRANSFORM_ORDER:
        raise ValueError(f"REMAP_STAGE_ORDER_VIOLATION:{list(stage_order)}!={list(TRANSFORM_ORDER)}")
    if not math.isfinite(fill_value):
        raise ValueError("REMAP_NON_FINITE:fill_value")

    arr = np.asarray(values, dtype=np.float64).reshape(FLAT_DIM).copy()
    mask = np.asarray(presence_mask, dtype=np.uint8).reshape(FLAT_DIM)
    if np.any((mask != 0) & (mask != 1)):
        raise ValueError("REMAP_INVALID_PRESENCE_MASK")
    if np.any((mask == 1) & ~np.isfinite(arr)):
        raise ValueError("REMAP_NON_FINITE:present_entry")

    # Stage 1: standardize observed entries only
    if mean is not None or std is not None:
        m = np.zeros(FLAT_DIM, dtype=np.float64) if mean is None else np.asarray(mean, dtype=np.float64).reshape(FLAT_DIM)
        s = np.ones(FLAT_DIM, dtype=np.float64) if std is None else np.asarray(std, dtype=np.float64).reshape(FLAT_DIM)
        if np.any(~np.isfinite(m)) or np.any(~np.isfinite(s)) or np.any(s <= 0.0):
            raise ValueError("REMAP_INVALID_STANDARDIZATION_PARAMS")
        obs_idx = mask == 1
        arr[obs_idx] = (arr[obs_idx] - m[obs_idx]) / s[obs_idx]

    # Stage 2: masked impute missing entries AFTER standardization
    arr[mask == 0] = fill_value

    # Stage 3: optional guarded linear projection
    proj_stats: dict[str, Any] | None = None
    if projection is not None:
        p_mat = np.asarray(projection, dtype=np.float64)
        proj_stats = compose_linear_transforms_v1([p_mat], require_invertible=True)
        if p_mat.shape[1] != FLAT_DIM:
            raise ValueError(f"REMAP_PROJECTION_INPUT_DIM_MISMATCH:{p_mat.shape[1]}!={FLAT_DIM}")
        out = p_mat @ arr
    else:
        out = arr

    return {
        "schema": SCHEMA,
        "status": "PROPOSAL_ONLY",
        "transformOrder": list(TRANSFORM_ORDER),
        "vector": out.astype(np.float32),
        "presenceMask": mask.copy(),
        "projectionStats": (
            None
            if proj_stats is None
            else {k: v for k, v in proj_stats.items() if k != "matrix"}
        ),
    }
