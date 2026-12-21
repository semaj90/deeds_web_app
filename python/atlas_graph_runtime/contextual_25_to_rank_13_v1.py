"""Fail-closed 25-column contextual MLP <-> 13D FourHead ranking ABI mapping.

Matches `scripts/atlas/audit-embedding-contextual-mlp-aten-v1.mjs`
(`CANDIDATE_FEATURE_NAMES_25`, `CONTEXTUAL_25_TO_RANK_13_V1`,
`projectContextual25ToRank13V1`) and imports the canonical 13D ABI directly
from `tree_node_ppr_hmm_multihead_ranker_v1.ATLAS_RANK_FEATURE_NAMES_V1`.

Rules:
- Never silently substitute `CANDIDATE_FEATURE_NAMES_25` for the 13D ABI.
- Note column 2 is `exact_symbol_match` (not `explicit_symbol_match`).
- `DIRECT_REQUIRES_QUALIFICATION` (3): `eg2_768_cos`, `bm25_csr_norm`,
  `explicit_symbol_hit` still require an independently qualified,
  identity-bound observation whose value agrees within 1e-6.
- `PROXY_ONLY` (3): `obo_overlap`, `ppr_score`, `ast_depth_norm` are NEVER
  aliased from contextual columns.
- `MISSING_FROM_CONTEXTUAL` (7): `eg2_512_cos`, `eg2_256_cos`, `eg2_128_cos`,
  `byte_ngram_csr_norm`, `tree_graphsage_cos`, `user_term_weight_norm`,
  `byte_span_log_norm`.
- All outputs carry `canonicalAuthority: False` and `writesPerformed: False`.
"""

from __future__ import annotations

from dataclasses import dataclass
import math
from typing import Any, Mapping, Sequence

from .tree_node_ppr_hmm_multihead_ranker_v1 import (
    ATLAS_RANK_FEATURE_NAMES_V1,
    ATLAS_RANK_FEATURE_SCHEMA_REVISION_V1,
    atlas_rank_feature_schema_sha256_v1,
)

CANDIDATE_FEATURE_NAMES_25: tuple[str, ...] = (
    "semantic_similarity_768",
    "lexical_score",
    "exact_symbol_match",
    "ast_signal",
    "authority_norm",
    "community_fit",
    "domain_fit_query",
    "concept_fit",
    "nary_relation_fit",
    "kmeans_centroid_similarity",
    "kmeans_cluster_rank",
    "som_distance",
    "som_neighbor_radius",
    "hilbert_locality",
    "summary_quality",
    "summary_provenance",
    "recency",
    "retrieval_frequency",
    "execution_utility",
    "graph_distance",
    "process_fit",
    "dependency_fanout",
    "feature_label_confidence",
    "source_revision_match",
    "representation_revision_match",
)

_CONTEXTUAL_INDEX: dict[str, int] = {
    name: idx for idx, name in enumerate(CANDIDATE_FEATURE_NAMES_25)
}

_REQUIRED_IDENTITY_KEYS: tuple[str, ...] = (
    "canonicalId",
    "sourceRevision",
    "workspaceRevision",
    "queryDigest",
)


@dataclass(frozen=True, slots=True)
class ContextualToRankMappingV1:
    rank: str
    direct: str | None = None
    proxies: tuple[str, ...] = ()

    @property
    def correspondence(self) -> str:
        if self.direct is not None:
            return "DIRECT_REQUIRES_QUALIFICATION"
        if self.proxies:
            return "PROXY_ONLY"
        return "MISSING_FROM_CONTEXTUAL"


CONTEXTUAL_25_TO_RANK_13_V1: tuple[ContextualToRankMappingV1, ...] = (
    ContextualToRankMappingV1(rank="eg2_768_cos", direct="semantic_similarity_768"),
    ContextualToRankMappingV1(rank="eg2_512_cos"),
    ContextualToRankMappingV1(rank="eg2_256_cos"),
    ContextualToRankMappingV1(rank="eg2_128_cos"),
    ContextualToRankMappingV1(rank="bm25_csr_norm", direct="lexical_score"),
    ContextualToRankMappingV1(rank="byte_ngram_csr_norm"),
    ContextualToRankMappingV1(rank="obo_overlap", proxies=("concept_fit",)),
    ContextualToRankMappingV1(rank="tree_graphsage_cos"),
    ContextualToRankMappingV1(
        rank="ppr_score", proxies=("authority_norm", "graph_distance")
    ),
    ContextualToRankMappingV1(rank="explicit_symbol_hit", direct="exact_symbol_match"),
    ContextualToRankMappingV1(rank="user_term_weight_norm"),
    ContextualToRankMappingV1(rank="ast_depth_norm", proxies=("ast_signal",)),
    ContextualToRankMappingV1(rank="byte_span_log_norm"),
)


def _validate_mapping_invariants() -> None:
    if len(CANDIDATE_FEATURE_NAMES_25) != 25:
        raise RuntimeError("CANDIDATE_FEATURE_NAMES_25_LENGTH_INVALID")
    if tuple(m.rank for m in CONTEXTUAL_25_TO_RANK_13_V1) != ATLAS_RANK_FEATURE_NAMES_V1:
        raise RuntimeError("CONTEXTUAL_25_TO_RANK_13_ORDER_MISMATCH")
    for m in CONTEXTUAL_25_TO_RANK_13_V1:
        if m.direct is not None and m.proxies:
            raise RuntimeError(f"CONTEXTUAL_MAPPING_AMBIGUOUS:{m.rank}")
        if m.direct is not None and m.direct not in _CONTEXTUAL_INDEX:
            raise RuntimeError(f"CONTEXTUAL_DIRECT_UNKNOWN:{m.direct}")
        for proxy in m.proxies:
            if proxy not in _CONTEXTUAL_INDEX:
                raise RuntimeError(f"CONTEXTUAL_PROXY_UNKNOWN:{proxy}")
    direct_count = sum(1 for m in CONTEXTUAL_25_TO_RANK_13_V1 if m.direct is not None)
    proxy_count = sum(1 for m in CONTEXTUAL_25_TO_RANK_13_V1 if m.proxies)
    missing_count = sum(
        1 for m in CONTEXTUAL_25_TO_RANK_13_V1 if m.direct is None and not m.proxies
    )
    if (direct_count, proxy_count, missing_count) != (3, 3, 7):
        raise RuntimeError("CONTEXTUAL_25_TO_RANK_13_COUNTS_INVALID")


_validate_mapping_invariants()


def _is_finite_real(value: Any) -> bool:
    return (
        isinstance(value, (int, float))
        and not isinstance(value, bool)
        and math.isfinite(float(value))
    )


def _is_nonempty_str(value: Any) -> bool:
    return isinstance(value, str) and bool(value.strip())


def project_contextual_25_to_rank_13_v1(
    *,
    contextual: Sequence[Any],
    observations: Mapping[str, Mapping[str, Any]] | None,
    identity: Mapping[str, Any],
) -> dict[str, Any]:
    """Project only independently qualified, identity-bound observations into 13D ABI."""
    if (
        not isinstance(contextual, Sequence)
        or isinstance(contextual, (str, bytes))
        or len(contextual) != len(CANDIDATE_FEATURE_NAMES_25)
    ):
        raise ValueError("CONTEXTUAL_RANK_IDENTITY_INVALID")
    if not isinstance(identity, Mapping) or not all(
        _is_nonempty_str(identity.get(key)) for key in _REQUIRED_IDENTITY_KEYS
    ):
        raise ValueError("CONTEXTUAL_RANK_IDENTITY_INVALID")

    obs_map = observations or {}
    values: list[float | None] = []
    availability: list[bool] = []
    dispositions: list[dict[str, str]] = []

    for mapping in CONTEXTUAL_25_TO_RANK_13_V1:
        obs = obs_map.get(mapping.rank)
        bound = (
            isinstance(obs, Mapping)
            and obs.get("qualification") == "QUALIFIED"
            and _is_nonempty_str(obs.get("producerRevision"))
            and _is_nonempty_str(obs.get("evidenceRef"))
            and all(obs.get(key) == identity[key] for key in _REQUIRED_IDENTITY_KEYS)
        )
        if bound:
            raw_value = obs.get("value")  # type: ignore[union-attr]
            if not _is_finite_real(raw_value):
                raise ValueError("CONTEXTUAL_RANK_VALUE_INVALID")
            numeric_value = float(raw_value)
            if mapping.rank == "explicit_symbol_hit" and numeric_value not in (0.0, 1.0):
                raise ValueError("CONTEXTUAL_RANK_VALUE_INVALID")
            if mapping.direct is not None:
                contextual_value = contextual[_CONTEXTUAL_INDEX[mapping.direct]]
                if not _is_finite_real(contextual_value) or (
                    abs(float(contextual_value) - numeric_value) > 1e-6
                ):
                    raise ValueError("CONTEXTUAL_RANK_DIRECT_VALUE_MISMATCH")
            values.append(numeric_value)
            availability.append(True)
            status = "QUALIFIED"
        else:
            values.append(None)
            availability.append(False)
            status = "UNAVAILABLE"

        dispositions.append(
            {
                "feature": mapping.rank,
                "status": status,
                "correspondence": mapping.correspondence,
            }
        )

    return {
        "featureNames": list(ATLAS_RANK_FEATURE_NAMES_V1),
        "featureSchemaRevision": ATLAS_RANK_FEATURE_SCHEMA_REVISION_V1,
        "featureSchemaSha256": atlas_rank_feature_schema_sha256_v1(),
        "values": values,
        "availability": availability,
        "dispositions": dispositions,
        "canonicalAuthority": False,
        "writesPerformed": False,
    }


def build_fourhead_candidate_row_from_projection_v1(
    projection: Mapping[str, Any],
) -> dict[str, Any]:
    """Convert a projection into a masked candidate payload for FourHead assembly.

    Unavailable entries become 0.0 strictly paired with `feature_availability_mask[i] = False`
    so `assemble_13d_candidate_feature_batch_v1` enforces the availability contract
    and `assemble_13d_candidate_features_v1` refuses incomplete rows.
    """
    names = list(projection.get("featureNames") or ())
    values = list(projection.get("values") or ())
    availability = list(projection.get("availability") or ())
    if (
        tuple(names) != ATLAS_RANK_FEATURE_NAMES_V1
        or projection.get("featureSchemaRevision") != ATLAS_RANK_FEATURE_SCHEMA_REVISION_V1
        or projection.get("featureSchemaSha256") != atlas_rank_feature_schema_sha256_v1()
        or len(values) != len(ATLAS_RANK_FEATURE_NAMES_V1)
        or len(availability) != len(ATLAS_RANK_FEATURE_NAMES_V1)
    ):
        raise ValueError("CONTEXTUAL_RANK_PROJECTION_INVALID")

    row: dict[str, Any] = {}
    mask: list[bool] = []
    for name, val, avail in zip(names, values, availability, strict=True):
        if not isinstance(avail, bool):
            raise ValueError("CONTEXTUAL_RANK_PROJECTION_INVALID")
        if avail:
            if not _is_finite_real(val):
                raise ValueError("CONTEXTUAL_RANK_VALUE_INVALID")
            row[name] = float(val)
        else:
            if val is not None:
                raise ValueError("CONTEXTUAL_RANK_UNAVAILABLE_VALUE_MUST_BE_NONE")
            row[name] = 0.0
        mask.append(avail)

    row["feature_availability_mask"] = mask
    return row


__all__ = [
    "CANDIDATE_FEATURE_NAMES_25",
    "CONTEXTUAL_25_TO_RANK_13_V1",
    "ContextualToRankMappingV1",
    "build_fourhead_candidate_row_from_projection_v1",
    "project_contextual_25_to_rank_13_v1",
]
