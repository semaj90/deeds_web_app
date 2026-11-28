"""Contextual feature + gated MLP fusion helpers for codebase semantic indexing and `ae:train` (v1).

Combines canonical 768-D semantic vectors with 24-D structural, AST/CST, 6-class domain,
4-D topology, and MRL energy signals (`768 + 24 = 792`) so `ae:train` and agentic dense
search MLP indexers consume more than raw 768-D embeddings.

Strictly non-promotional (`canonicalAuthority=False`, `derivedOnly=True`). Never mutates PG18
or mixes EG1 (`semantic_768`) and EG2 (`eg2_768`) representations.
"""

from __future__ import annotations

from dataclasses import dataclass
from hashlib import sha256
import json
import math
from typing import Any, Mapping, Sequence

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

CONTEXT_FEATURE_REVISION_V1 = "atlas.codebase-mlp-context.768+24.v1"
CONTEXT_FEATURE_DIM_V1 = 24
CONTEXTUAL_CONCAT_DIM_V1 = 768 + CONTEXT_FEATURE_DIM_V1

DOMAIN_CLASSES_V1: tuple[str, ...] = (
    "retrieval",
    "graph",
    "database",
    "gpu_compute",
    "frontend",
    "governance",
)

REPRESENTATION_FAMILIES_V1 = frozenset({"semantic_768", "eg2_768"})


def _finite_float(value: Any, default: float = 0.0) -> float:
    if value is None or isinstance(value, bool):
        return default
    try:
        num = float(value)
    except (TypeError, ValueError):
        return default
    return num if math.isfinite(num) else default


def l2_normalize_rows_np(matrix: np.ndarray) -> np.ndarray:
    arr = np.ascontiguousarray(matrix, dtype=np.float32)
    if arr.ndim != 2 or not np.isfinite(arr).all():
        raise ValueError("CONTEXT_VECTOR_MATRIX_NON_FINITE")
    norms = np.linalg.norm(arr, axis=1, keepdims=True)
    norms = np.where(norms > 1e-12, norms, 1.0)
    return (arr / norms).astype(np.float32)


def mrl_slice_l2_np(embeddings_768: np.ndarray, dim: int) -> np.ndarray:
    if dim not in (768, 512, 256, 128, 64):
        raise ValueError(f"UNSUPPORTED_MRL_DIM:{dim}")
    arr = np.ascontiguousarray(embeddings_768, dtype=np.float32)
    if arr.ndim != 2 or arr.shape[1] != 768:
        raise ValueError(f"EXPECTED_768D_MATRIX, got {arr.shape}")
    return l2_normalize_rows_np(arr[:, :dim])


def build_contextual_feature_vector_v1(
    row: Mapping[str, Any],
    embedding_768: np.ndarray | Sequence[float] | None = None,
) -> np.ndarray:
    """Build deterministic 24-D structural/AST/domain/topology context vector for one chunk."""
    vec = np.zeros(CONTEXT_FEATURE_DIM_V1, dtype=np.float32)

    # 0..5: 6-class domain one-hot (or soft probability map if provided)
    domain_probs = row.get("domain_probs")
    if isinstance(domain_probs, Mapping):
        for idx, name in enumerate(DOMAIN_CLASSES_V1):
            vec[idx] = max(0.0, min(1.0, _finite_float(domain_probs.get(name), 0.0)))
    else:
        domain = str(row.get("domain") or "").strip().lower()
        for idx, name in enumerate(DOMAIN_CLASSES_V1):
            if domain == name:
                vec[idx] = 1.0

    # 6..9: 4-D topology L1 coordinates (bounded [-1, 1] / [0, 1])
    topo = row.get("topology_4d")
    if isinstance(topo, (list, tuple)) and len(topo) >= 4:
        for i in range(4):
            vec[6 + i] = max(-10.0, min(10.0, _finite_float(topo[i], 0.0)))

    # 10..23: structural, file-type, AST/CST, and graph signals
    content = str(row.get("content") or "")
    rel_path = str(row.get("relative_path") or row.get("source_ref") or "").lower()
    symbol = str(row.get("symbol") or "").strip()

    line_count = content.count("\n") + (1 if content else 0)
    char_len = len(content)
    path_depth = len([p for p in rel_path.split("/") if p])

    vec[10] = min(1.0, math.log1p(line_count) / math.log1p(500.0))
    vec[11] = min(1.0, math.log1p(char_len) / math.log1p(16000.0))
    vec[12] = min(1.0, path_depth / 12.0)
    vec[13] = 1.0 if rel_path.endswith((".ts", ".mts", ".js", ".mjs")) else 0.0
    vec[14] = 1.0 if rel_path.endswith(".svelte") else 0.0
    vec[15] = 1.0 if rel_path.endswith(".py") else 0.0
    vec[16] = 1.0 if rel_path.endswith(".go") else 0.0
    vec[17] = 1.0 if rel_path.endswith(".sql") else 0.0
    vec[18] = 1.0 if (".spec." in rel_path or ".test." in rel_path or "/tests/" in rel_path) else 0.0
    vec[19] = 1.0 if symbol else 0.0

    cst_span = row.get("cst_span")
    cst_len = 0.0
    if isinstance(cst_span, (list, tuple)) and len(cst_span) >= 2:
        cst_len = max(0.0, _finite_float(cst_span[1], 0.0) - _finite_float(cst_span[0], 0.0))
    vec[20] = min(1.0, math.log1p(cst_len) / math.log1p(8000.0))
    vec[21] = min(1.0, math.log1p(max(0.0, _finite_float(row.get("graph_degree"), 0.0))) / math.log1p(64.0))
    vec[22] = max(0.0, min(1.0, _finite_float(row.get("pagerank"), 0.0)))

    # 23: MRL-128 energy concentration ratio (first 128 dims vs full 768 dims)
    if embedding_768 is not None:
        emb = np.asarray(embedding_768, dtype=np.float32)
        if emb.shape == (768,) and np.isfinite(emb).all():
            full_norm = float(np.linalg.norm(emb))
            if full_norm > 1e-12:
                vec[23] = float(np.linalg.norm(emb[:128]) / full_norm)

    if not np.isfinite(vec).all():
        raise ValueError("CONTEXT_FEATURE_VECTOR_NON_FINITE")
    return vec


@dataclass(frozen=True)
class ContextualAePacketV1:
    representation_id: str
    feature_revision: str
    semantic_768: np.ndarray
    mrl_256: np.ndarray
    mrl_128: np.ndarray
    context_24: np.ndarray
    contextual_792: np.ndarray
    packet_sha256: str
    canonical_authority: bool = False
    derived_only: bool = True


def build_contextual_ae_packet_v1(
    embeddings_768: np.ndarray,
    rows: Sequence[Mapping[str, Any]],
    *,
    representation_id: str = "semantic_768",
) -> ContextualAePacketV1:
    """Assemble isolated, checksummed 768+24=792 contextual packet for `ae:train` & MLP indexing."""
    if representation_id not in REPRESENTATION_FAMILIES_V1:
        raise ValueError(f"INVALID_REPRESENTATION_FAMILY:{representation_id}")
    sem = l2_normalize_rows_np(embeddings_768)
    if sem.shape[1] != 768:
        raise ValueError(f"EXPECTED_768D, got {sem.shape[1]}")
    if len(rows) != sem.shape[0]:
        raise ValueError("ROW_COUNT_EMBEDDING_MISMATCH")

    ctx = np.stack(
        [build_contextual_feature_vector_v1(row, sem[idx]) for idx, row in enumerate(rows)],
        axis=0,
    ).astype(np.float32)
    contextual_792 = np.ascontiguousarray(np.concatenate([sem, ctx], axis=1), dtype=np.float32)
    digest = "sha256:" + sha256(contextual_792.tobytes()).hexdigest()

    return ContextualAePacketV1(
        representation_id=representation_id,
        feature_revision=CONTEXT_FEATURE_REVISION_V1,
        semantic_768=sem,
        mrl_256=mrl_slice_l2_np(sem, 256),
        mrl_128=mrl_slice_l2_np(sem, 128),
        context_24=ctx,
        contextual_792=contextual_792,
        packet_sha256=digest,
    )


class ContextualSemanticMlpFusionV1(nn.Module):
    """Gated residual MLP projecting (semantic_768, context_24) -> L2-normalized 768D & 128D.

    Keeps `NestedSemanticAutoencoder` 768D input ABI intact while letting `ae:train` and
    agentic dense search indexers condition on AST/CST, domain, topology, and graph signals.
    """

    def __init__(
        self,
        semantic_dim: int = 768,
        context_dim: int = CONTEXT_FEATURE_DIM_V1,
        hidden_dim: int = 512,
        bottleneck_dim: int = 128,
        seed: int = 0xA71A5,
    ) -> None:
        super().__init__()
        if semantic_dim != 768:
            raise ValueError("SEMANTIC_DIM_MUST_BE_768")
        if context_dim != CONTEXT_FEATURE_DIM_V1:
            raise ValueError(f"CONTEXT_DIM_MUST_BE_{CONTEXT_FEATURE_DIM_V1}")
        torch.manual_seed(seed)
        self.semantic_dim = semantic_dim
        self.context_dim = context_dim
        self.ctx_mlp = nn.Sequential(
            nn.Linear(semantic_dim + context_dim, hidden_dim),
            nn.GELU(),
            nn.LayerNorm(hidden_dim),
            nn.Linear(hidden_dim, semantic_dim),
        )
        self.ctx_gate = nn.Sequential(
            nn.Linear(semantic_dim + context_dim, semantic_dim),
            nn.Sigmoid(),
        )
        self.bottleneck = nn.Sequential(
            nn.Linear(semantic_dim, 256),
            nn.GELU(),
            nn.Linear(256, bottleneck_dim),
        )

    def forward(self, semantic_768: torch.Tensor, context_24: torch.Tensor) -> dict[str, torch.Tensor]:
        if semantic_768.shape[-1] != self.semantic_dim or context_24.shape[-1] != self.context_dim:
            raise ValueError("CONTEXTUAL_MLP_SHAPE_MISMATCH")
        joined = torch.cat([semantic_768, context_24], dim=-1)
        delta = self.ctx_mlp(joined)
        gate = self.ctx_gate(joined)
        fused_768 = F.normalize(semantic_768 + gate * delta, p=2, dim=-1)
        latent_128 = F.normalize(self.bottleneck(fused_768), p=2, dim=-1)
        return {
            "fused_768": fused_768,
            "latent_128": latent_128,
            "mrl_128": F.normalize(fused_768[..., :128], p=2, dim=-1),
        }
