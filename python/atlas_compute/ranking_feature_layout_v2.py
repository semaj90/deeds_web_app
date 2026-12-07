"""Candidate feature layout V2: explicit missing-mask tensor and revision metadata.

The numeric row is 8 float32 values; mask is 8 uint8 values. GPU sidecars
may concatenate masks into a 16-column float32 scoring tensor ONLY after
the canonical per-field layout has been verified. ANN vectors are separate.
"""
from __future__ import annotations
from dataclasses import dataclass
import hashlib
import json
from typing import Mapping, Sequence
from .ranking_alignment_v1 import AlignedCandidate, FEATURES

SCHEMA = "atlas.ranking-feature-layout.v2"
VECTOR_DIM = 768

@dataclass(frozen=True)
class FeatureLayoutV2:
    feature_names: tuple[str, ...]
    numeric_dtype: str
    missing_dtype: str
    scoring_width: int
    semantic_dim: int
    mask_semantics: str
    schema_sha256: str

_LAYOUT_FIELDS = {
    "schema": SCHEMA,
    "feature_names": list(FEATURES),
    "numeric_dtype": "float32",
    "missing_dtype": "uint8",
    "scoring_width": 2 * len(FEATURES),
    "semantic_dim": VECTOR_DIM,
    "mask_semantics": "1=missing;0=present",
    "column_order": "features_then_missing_mask",
}
_LAYOUT_CANONICAL = json.dumps(_LAYOUT_FIELDS, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
LAYOUT = FeatureLayoutV2(
    FEATURES, "float32", "uint8", 2 * len(FEATURES),
    VECTOR_DIM, "1=missing;0=present", hashlib.sha256(_LAYOUT_CANONICAL).hexdigest(),
)

SOURCE_RANKING_FEATURE_SCHEMA_V1 = "atlas.ranking-feature-row.v1"
SOURCE_RANKING_FEATURE_NAMES_V1 = (
    "cosine", "bm25", "topology", "authority", "recency", "cache_hit", "hmm_error_risk", "rerank_score",
)

def crosswalk_ranking_feature_row_v1(
    row: Mapping[str, object],
    *,
    source_schema: str,
    feature_provenance: Mapping[str, Mapping[str, object]] | None = None,
) -> dict[str, object]:
    """Project the runtime RankingFeatureRow into the offline V2 layout.

    Only cosine -> semantic_similarity and BM25 -> fts_score have a candidate
    mapping, and only when their representation/executor metadata is supplied.
    All other target features stay masked missing. This adapter intentionally
    omits candidate identity and labels and never admits data for training.
    Provenance here is caller-supplied metadata, not independent verification.
    """
    import math

    if source_schema != SOURCE_RANKING_FEATURE_SCHEMA_V1:
        raise ValueError("RANK_CROSSWALK_SOURCE_SCHEMA_UNSUPPORTED")
    if not isinstance(row, Mapping):
        raise ValueError("RANK_CROSSWALK_ROW_INVALID")
    if any(name not in row for name in SOURCE_RANKING_FEATURE_NAMES_V1):
        raise ValueError("RANK_CROSSWALK_SOURCE_FEATURE_MISSING")

    source_values: dict[str, float] = {}
    for name in SOURCE_RANKING_FEATURE_NAMES_V1:
        raw = row[name]
        if isinstance(raw, bool):
            if name != "cache_hit":
                raise ValueError(f"RANK_CROSSWALK_FEATURE_INVALID:{name}")
            value = float(raw)
        else:
            try:
                value = float(raw)
            except (TypeError, ValueError) as exc:
                raise ValueError(f"RANK_CROSSWALK_FEATURE_INVALID:{name}") from exc
        if not math.isfinite(value) or value < 0 or value > 1:
            raise ValueError(f"RANK_CROSSWALK_FEATURE_RANGE_INVALID:{name}")
        source_values[name] = value

    provenance = feature_provenance or {}
    values = [0.0] * len(FEATURES)
    missing = [True] * len(FEATURES)
    mapped_sources: dict[str, str] = {}

    def has_metadata(source_name: str, required: tuple[str, ...], expected: Mapping[str, str]) -> bool:
        metadata = provenance.get(source_name)
        if not isinstance(metadata, Mapping):
            return False
        return all(
            isinstance(metadata.get(key), str) and bool(str(metadata[key]).strip())
            for key in required
        ) and all(metadata.get(key) == value for key, value in expected.items())

    target_index = {name: index for index, name in enumerate(FEATURES)}
    mappings = (
        ("cosine", "semantic_similarity", ("model_revision", "representation_revision"), {"score_kind": "semantic_cosine"}),
        ("bm25", "fts_score", ("executor_revision",), {"score_source": "postgres_fts"}),
    )
    for source_name, target_name, required, expected in mappings:
        if has_metadata(source_name, required, expected):
            index = target_index[target_name]
            values[index] = source_values[source_name]
            missing[index] = False
            mapped_sources[target_name] = source_name

    return {
        "schema": "atlas.ranking-feature-crosswalk-proposal.v1",
        "source_schema": SOURCE_RANKING_FEATURE_SCHEMA_V1,
        "target_schema": SCHEMA,
        "target_feature_names": FEATURES,
        "target_values": tuple(values),
        "target_missing": tuple(missing),
        "mapped_sources": mapped_sources,
        "unmapped_source_features": tuple(
            name for name in SOURCE_RANKING_FEATURE_NAMES_V1 if name not in mapped_sources.values()
        ),
        "feature_layout_sha256": LAYOUT.schema_sha256,
        "provenance_status": "CALLER_SUPPLIED_UNVERIFIED",
        "candidate_identity_status": "NOT_INCLUDED",
        "label_status": "NOT_INCLUDED",
        "canonical_admission": "NOT_PROVEN",
        "training_eligible": False,
    }

def xgboost_feature_fields_from_crosswalk_v1(crosswalk: Mapping[str, object]) -> dict[str, object]:
    """Convert the V2 ordered values/mask into the grouped-XGBoost row convention.

    The grouped dataset builder represents missing features as NaN. This adapter
    translates masked slots to ``None`` for that existing builder to encode as
    NaN, while preserving actual numeric zeroes. Candidate identity, query ID,
    and labels must be supplied separately by their owning reviewed-data path.
    """
    import math

    if not isinstance(crosswalk, Mapping) or crosswalk.get("schema") != "atlas.ranking-feature-crosswalk-proposal.v1":
        raise ValueError("RANK_XGB_CROSSWALK_SCHEMA_INVALID")
    if crosswalk.get("target_schema") != SCHEMA or tuple(crosswalk.get("target_feature_names", ())) != FEATURES:
        raise ValueError("RANK_XGB_CROSSWALK_LAYOUT_MISMATCH")
    values = crosswalk.get("target_values")
    missing = crosswalk.get("target_missing")
    if not isinstance(values, (tuple, list)) or not isinstance(missing, (tuple, list)) or len(values) != len(FEATURES) or len(missing) != len(FEATURES):
        raise ValueError("RANK_XGB_CROSSWALK_ROW_WIDTH_INVALID")

    fields: dict[str, float | None] = {}
    for name, value, is_missing in zip(FEATURES, values, missing):
        if not isinstance(is_missing, bool):
            raise ValueError(f"RANK_XGB_CROSSWALK_MASK_INVALID:{name}")
        if is_missing:
            fields[name] = None
            continue
        if isinstance(value, bool):
            raise ValueError(f"RANK_XGB_CROSSWALK_VALUE_INVALID:{name}")
        try:
            numeric = float(value)
        except (TypeError, ValueError) as exc:
            raise ValueError(f"RANK_XGB_CROSSWALK_VALUE_INVALID:{name}") from exc
        if not math.isfinite(numeric):
            raise ValueError(f"RANK_XGB_CROSSWALK_VALUE_NONFINITE:{name}")
        fields[name] = numeric

    return {
        "schema": "atlas.ranking-feature-xgboost-fields.v1",
        "feature_names": FEATURES,
        "features": fields,
        "identity_status": "EXTERNAL_OWNER_REQUIRED",
        "label_status": "EXTERNAL_REVIEW_REQUIRED",
        "training_eligible": False,
    }

def encode_cpu(rows: Sequence[AlignedCandidate]):
    import numpy as np
    values = np.ascontiguousarray([r.values for r in rows], dtype="<f4").reshape((-1, len(FEATURES)))
    mask = np.ascontiguousarray([r.missing for r in rows], dtype=np.uint8).reshape((-1, len(FEATURES)))
    scoring = np.concatenate((values, mask.astype(np.float32)), axis=1).astype(np.float32, copy=False)
    if not np.isfinite(values).all() or not np.isfinite(scoring).all():
        raise ValueError("RANK_MATRIX_NONFINITE")
    if not values.flags.c_contiguous or not scoring.flags.c_contiguous:
        raise ValueError("RANK_MATRIX_NOT_CONTIGUOUS")
    return values, mask, scoring

def validate_semantic_vectors(vectors, *, expected_rows: int):
    import numpy as np
    arr = np.asarray(vectors, dtype=np.float32)
    if arr.shape != (expected_rows, VECTOR_DIM):
        raise ValueError("RANK_SEMANTIC_768_REQUIRED")
    if not np.isfinite(arr).all():
        raise ValueError("RANK_SEMANTIC_NONFINITE")
    return np.ascontiguousarray(arr)
