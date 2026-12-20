"""Nested semantic autoencoder candidate for Parent Atlas.

The encoder is 768 -> 512 -> 256 -> 128. The 256-dimensional stage is exposed as
latent_256, the learned 128-dimensional bottleneck as latent_128, and latent_64 is
the normalized 64-coordinate prefix of latent_128. Optional 4D topology features
are a separate derived lane and are not emitted by this model.

This module is a derived-routing experiment. It never promotes latent vectors to
canonical semantic evidence; exact semantic_768 remains the refinement oracle.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass
from hashlib import sha256
import json
from typing import Any, Iterable, Sequence

import numpy as np
import torch
from torch import nn
from torch.nn import functional as F


@dataclass(frozen=True)
class NestedAutoencoderConfig:
    input_dim: int = 768
    hidden_dim: int = 512
    latent256_dim: int = 256
    latent128_dim: int = 128
    latent64_dim: int = 64
    architecture_revision: str = "atlas.latent-ae.768-512-256-128.v2"
    reconstruction_256_weight: float = 1.0
    reconstruction_128_weight: float = 0.85
    reconstruction_64_weight: float = 0.7
    cosine_weight: float = 0.25
    pairwise_weight: float = 0.10
    seed: int = 0xA71A5

    def validate(self) -> None:
        if self.input_dim != 768:
            raise ValueError("Parent Atlas canonical semantic dimension must remain 768")
        if self.latent256_dim != 256 or self.latent128_dim != 128 or self.latent64_dim != 64:
            raise ValueError("reference nested dimensions must be 256, 128, and 64")
        if self.latent64_dim > self.latent128_dim or self.latent128_dim > self.latent256_dim:
            raise ValueError("nesting must satisfy latent64 <= latent128 <= latent256")
        for name in (
            "reconstruction_256_weight",
            "reconstruction_128_weight",
            "reconstruction_64_weight",
            "cosine_weight",
            "pairwise_weight",
        ):
            if getattr(self, name) < 0:
                raise ValueError(f"{name} must be non-negative")


class NestedSemanticAutoencoder(nn.Module):
    """Encode 768 -> 512 -> 256 -> 128; latent64 is a prefix of latent128.

    latent256 is an intermediate learned stage. latent128 is a separately learned
    bottleneck, not a truncation of latent256. The 64D tier is a normalized prefix
    of latent128. This is a new checkpoint ABI; old 768->384->256 checkpoints are
    intentionally not shape-compatible.
    """

    def __init__(self, config: NestedAutoencoderConfig | None = None) -> None:
        super().__init__()
        self.config = config or NestedAutoencoderConfig()
        self.config.validate()
        torch.manual_seed(self.config.seed)
        self.encoder_512 = nn.Sequential(
            nn.Linear(self.config.input_dim, self.config.hidden_dim),
            nn.GELU(),
        )
        self.encoder_256 = nn.Sequential(
            nn.Linear(self.config.hidden_dim, self.config.latent256_dim),
            nn.GELU(),
            nn.LayerNorm(self.config.latent256_dim),
        )
        self.encoder_128 = nn.Sequential(
            nn.Linear(self.config.latent256_dim, self.config.latent128_dim),
            nn.LayerNorm(self.config.latent128_dim),
        )
        self.decoder256 = nn.Sequential(
            nn.Linear(self.config.latent256_dim, self.config.hidden_dim),
            nn.GELU(),
            nn.Linear(self.config.hidden_dim, self.config.input_dim),
        )
        self.decoder128 = nn.Sequential(
            nn.Linear(self.config.latent128_dim, self.config.hidden_dim),
            nn.GELU(),
            nn.Linear(self.config.hidden_dim, self.config.input_dim),
        )
        self.decoder64 = nn.Sequential(
            nn.Linear(self.config.latent64_dim, self.config.hidden_dim),
            nn.GELU(),
            nn.Linear(self.config.hidden_dim, self.config.input_dim),
        )

    def encode(self, semantic_768: torch.Tensor) -> tuple[torch.Tensor, torch.Tensor, torch.Tensor]:
        if semantic_768.ndim != 2 or semantic_768.shape[1] != self.config.input_dim:
            raise ValueError(f"expected [N,{self.config.input_dim}] semantic matrix")
        stage512 = self.encoder_512(semantic_768)
        latent256 = F.normalize(self.encoder_256(stage512), p=2, dim=-1)
        latent128 = F.normalize(self.encoder_128(latent256), p=2, dim=-1)
        latent64 = F.normalize(latent128[:, : self.config.latent64_dim], p=2, dim=-1)
        return latent256, latent128, latent64

    def decode256(self, latent256: torch.Tensor) -> torch.Tensor:
        return F.normalize(self.decoder256(latent256), p=2, dim=-1)

    def decode128(self, latent128: torch.Tensor) -> torch.Tensor:
        return F.normalize(self.decoder128(latent128), p=2, dim=-1)

    def decode64(self, latent64: torch.Tensor) -> torch.Tensor:
        return F.normalize(self.decoder64(latent64), p=2, dim=-1)

    def forward(self, semantic_768: torch.Tensor) -> dict[str, torch.Tensor]:
        source = F.normalize(semantic_768, p=2, dim=-1)
        latent256, latent128, latent64 = self.encode(source)
        decoded256 = self.decode256(latent256)
        decoded128 = self.decode128(latent128)
        decoded64 = self.decode64(latent64)
        return {
            "source": source,
            "latent256": latent256,
            "latent128": latent128,
            "latent64": latent64,
            "decoded256": decoded256,
            "decoded128": decoded128,
            "decoded64": decoded64,
        }


def _pairwise_cosine(matrix: torch.Tensor) -> torch.Tensor:
    normalized = F.normalize(matrix, p=2, dim=-1)
    return normalized @ normalized.T


def nested_autoencoder_loss(
    outputs: dict[str, torch.Tensor],
    config: NestedAutoencoderConfig | None = None,
) -> tuple[torch.Tensor, dict[str, float]]:
    cfg = config or NestedAutoencoderConfig()
    source = outputs["source"]
    decoded256 = outputs["decoded256"]
    decoded128 = outputs["decoded128"]
    decoded64 = outputs["decoded64"]

    mse256 = F.mse_loss(decoded256, source)
    mse128 = F.mse_loss(decoded128, source)
    mse64 = F.mse_loss(decoded64, source)
    cos256 = 1.0 - F.cosine_similarity(decoded256, source, dim=-1).mean()
    cos128 = 1.0 - F.cosine_similarity(decoded128, source, dim=-1).mean()
    cos64 = 1.0 - F.cosine_similarity(decoded64, source, dim=-1).mean()

    if source.shape[0] > 1:
        source_pairs = _pairwise_cosine(source)
        latent256_pairs = _pairwise_cosine(outputs["latent256"])
        latent128_pairs = _pairwise_cosine(outputs["latent128"])
        latent64_pairs = _pairwise_cosine(outputs["latent64"])
        pairwise = (1.0 / 3.0) * (
            F.mse_loss(latent256_pairs, source_pairs) +
            F.mse_loss(latent128_pairs, source_pairs) +
            F.mse_loss(latent64_pairs, source_pairs)
        )
    else:
        pairwise = source.new_zeros(())

    total = (
        cfg.reconstruction_256_weight * mse256 +
        cfg.reconstruction_128_weight * mse128 +
        cfg.reconstruction_64_weight * mse64 +
        cfg.cosine_weight * (cos256 + cos128 + cos64) +
        cfg.pairwise_weight * pairwise
    )
    metrics = {
        "loss": float(total.detach().cpu()),
        "mse256": float(mse256.detach().cpu()),
        "mse128": float(mse128.detach().cpu()),
        "mse64": float(mse64.detach().cpu()),
        "cosine_loss256": float(cos256.detach().cpu()),
        "cosine_loss128": float(cos128.detach().cpu()),
        "cosine_loss64": float(cos64.detach().cpu()),
        "pairwise_loss": float(pairwise.detach().cpu()),
    }
    return total, metrics


def exact_knn_indices(matrix: np.ndarray, k: int, *, max_score_bytes: int = 32 * 1024 * 1024) -> np.ndarray:
    """CPU exact cosine oracle with bounded score blocks and stable ordinal ties."""
    values = np.asarray(matrix, dtype=np.float32)
    if values.ndim != 2:
        raise ValueError("matrix must be rank-2")
    if not 0 < k < len(values):
        raise ValueError("k must be positive and less than row count")
    norms = np.linalg.norm(values, axis=1, keepdims=True)
    if not np.isfinite(values).all() or not np.isfinite(norms).all():
        raise ValueError("non-finite vector")
    if np.any(norms <= 0):
        raise ValueError("zero-norm vector")
    if not isinstance(max_score_bytes, int) or max_score_bytes < len(values) * values.dtype.itemsize:
        raise ValueError("score budget cannot hold one row")
    values = values / norms
    block_rows = min(len(values), max_score_bytes // (len(values) * values.dtype.itemsize))
    neighbors = np.empty((len(values), k), dtype=np.int64)
    for start in range(0, len(values), block_rows):
        stop = min(start + block_rows, len(values))
        scores = values[start:stop] @ values.T
        scores[np.arange(stop - start), np.arange(start, stop)] = -np.inf
        # Sorting all columns preserves the previous deterministic tie policy.
        neighbors[start:stop] = np.argsort(-scores, axis=1, kind="stable")[:, :k]
    return neighbors


def knn_recall(reference: np.ndarray, candidate: np.ndarray, k: int) -> float:
    reference_neighbors = exact_knn_indices(reference, k)
    candidate_neighbors = exact_knn_indices(candidate, k)
    overlap = 0
    for ref_row, candidate_row in zip(reference_neighbors, candidate_neighbors, strict=True):
        overlap += len(set(map(int, ref_row)).intersection(map(int, candidate_row)))
    return overlap / (len(reference_neighbors) * k)


def quantize_int8_rows_v1(vectors: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Symmetric per-vector INT8 candidate-storage quantizer; returns codes and FP32 scales."""
    values = np.asarray(vectors, dtype=np.float32)
    if values.ndim != 2 or values.shape[0] == 0 or values.shape[1] == 0:
        raise ValueError("INT8_EXPECTED_NONEMPTY_MATRIX")
    if not np.isfinite(values).all():
        raise ValueError("INT8_NON_FINITE_INPUT")
    max_abs = np.max(np.abs(values), axis=1)
    scales = (max_abs / np.float32(127.0)).astype(np.float32)
    scales[scales == 0] = np.float32(1.0)
    codes = np.clip(np.rint(values / scales[:, None]), -127, 127).astype(np.int8)
    return codes, scales


def dequantize_int8_rows_v1(codes: np.ndarray, scales: np.ndarray) -> np.ndarray:
    """Validate and decode rowwise symmetric INT8 values to FP32."""
    quantized = np.asarray(codes)
    scale_values = np.asarray(scales, dtype=np.float32)
    if quantized.ndim != 2 or quantized.dtype != np.int8 or quantized.shape[0] == 0 or quantized.shape[1] == 0:
        raise ValueError("INT8_EXPECTED_NONEMPTY_INT8_MATRIX")
    if scale_values.shape != (quantized.shape[0],):
        raise ValueError("INT8_SCALE_ROW_COUNT_MISMATCH")
    if not np.isfinite(scale_values).all() or np.any(scale_values <= 0):
        raise ValueError("INT8_SCALE_INVALID")
    if np.any(quantized == np.iinfo(np.int8).min):
        raise ValueError("INT8_RESERVED_NEGATIVE_128")
    decoded = quantized.astype(np.float32) * scale_values[:, None]
    if not np.isfinite(decoded).all():
        raise ValueError("INT8_DEQUANTIZED_NON_FINITE")
    return decoded


def evaluate_int8_candidate_retrieval_v1(
    queries: np.ndarray,
    candidates: np.ndarray,
    *,
    k: int = 10,
    excluded_candidate_ordinals: Sequence[int | None] | None = None,
) -> dict[str, Any]:
    """Compare FP32 query-to-candidate Top-K with rowwise-INT8 candidate Top-K.

    This is a proposal-only CPU measurement. It does not train a model, create a durable
    representation, or establish judged relevance.
    """
    query_values = np.asarray(queries, dtype=np.float32)
    candidate_values = np.asarray(candidates, dtype=np.float32)
    if query_values.ndim != 2 or candidate_values.ndim != 2 or query_values.shape[1] != candidate_values.shape[1]:
        raise ValueError("INT8_QUERY_CANDIDATE_SHAPE_MISMATCH")
    if query_values.shape[0] == 0 or candidate_values.shape[0] == 0:
        raise ValueError("INT8_QUERY_CANDIDATE_EMPTY")
    if not np.isfinite(query_values).all() or not np.isfinite(candidate_values).all():
        raise ValueError("INT8_NON_FINITE_INPUT")
    if not 0 < k < candidate_values.shape[0]:
        raise ValueError("INT8_TOPK_INVALID")
    if excluded_candidate_ordinals is None:
        excluded = [None] * query_values.shape[0]
    else:
        excluded = list(excluded_candidate_ordinals)
        if len(excluded) != query_values.shape[0]:
            raise ValueError("INT8_EXCLUSION_ROW_COUNT_MISMATCH")
        if any(value is not None and (not isinstance(value, (int, np.integer)) or value < 0 or value >= candidate_values.shape[0]) for value in excluded):
            raise ValueError("INT8_EXCLUSION_ORDINAL_INVALID")

    query_norms = np.linalg.norm(query_values, axis=1, keepdims=True)
    candidate_norms = np.linalg.norm(candidate_values, axis=1, keepdims=True)
    if np.any(query_norms <= 0) or np.any(candidate_norms <= 0):
        raise ValueError("INT8_ZERO_NORM_VECTOR")
    normalized_queries = query_values / query_norms
    normalized_candidates = candidate_values / candidate_norms
    codes, scales = quantize_int8_rows_v1(normalized_candidates)
    decoded = dequantize_int8_rows_v1(codes, scales)
    decoded_norms = np.linalg.norm(decoded, axis=1, keepdims=True)
    if np.any(decoded_norms <= 0):
        raise ValueError("INT8_DEQUANTIZED_ZERO_NORM")
    decoded /= decoded_norms

    fp32_scores = normalized_queries @ normalized_candidates.T
    int8_scores = normalized_queries @ decoded.T
    fp32_topk = np.empty((query_values.shape[0], k), dtype=np.int64)
    int8_topk = np.empty_like(fp32_topk)
    for row, excluded_ordinal in enumerate(excluded):
        if excluded_ordinal is not None:
            fp32_scores[row, int(excluded_ordinal)] = -np.inf
            int8_scores[row, int(excluded_ordinal)] = -np.inf
        fp32_topk[row] = np.argsort(-fp32_scores[row], kind="stable")[:k]
        int8_topk[row] = np.argsort(-int8_scores[row], kind="stable")[:k]
    overlap = [len(set(ref).intersection(map(int, got))) / k for ref, got in zip(fp32_topk, int8_topk, strict=True)]
    fp32_payload_bytes = int(normalized_candidates.nbytes)
    int8_payload_bytes = int(codes.nbytes + scales.nbytes)
    return {
        "schema": "atlas.int8-candidate-retrieval-evaluation.v1",
        "status": "FIXTURE_OR_FROZEN_COHORT_ONLY",
        "authority": "PROPOSAL_ONLY",
        "canonicalAuthority": False,
        "retrievalVote": False,
        "rows": int(candidate_values.shape[0]),
        "queries": int(query_values.shape[0]),
        "dimensions": int(candidate_values.shape[1]),
        "topK": k,
        "recallAtKVsFp32": float(np.mean(overlap)),
        "fp32PayloadBytes": fp32_payload_bytes,
        "int8PayloadBytes": int8_payload_bytes,
        "storageRatioInt8ToFp32": int8_payload_bytes / fp32_payload_bytes,
        "scalePolicy": "SYMMETRIC_PER_ROW_FP32_SCALE_S127",
        "queryPrecision": "FP32",
        "candidateRescore": "NONE",
        "judgedRelevance": False,
    }


def evaluate_nested_latents(
    semantic_768: np.ndarray,
    latent256: np.ndarray,
    latent128: np.ndarray,
    latent64: np.ndarray,
    decoded256: np.ndarray,
    decoded128: np.ndarray,
    decoded64: np.ndarray,
    *,
    k: int = 10,
) -> dict[str, float]:
    source = np.asarray(semantic_768, dtype=np.float32)
    source_norm = source / np.linalg.norm(source, axis=1, keepdims=True)
    decoded256_norm = decoded256 / np.linalg.norm(decoded256, axis=1, keepdims=True)
    decoded128_norm = decoded128 / np.linalg.norm(decoded128, axis=1, keepdims=True)
    decoded64_norm = decoded64 / np.linalg.norm(decoded64, axis=1, keepdims=True)
    return {
        "reconstruction_mse_256": float(np.mean((source_norm - decoded256_norm) ** 2)),
        "reconstruction_mse_128": float(np.mean((source_norm - decoded128_norm) ** 2)),
        "reconstruction_mse_64": float(np.mean((source_norm - decoded64_norm) ** 2)),
        "reconstruction_cosine_256": float(np.mean(np.sum(source_norm * decoded256_norm, axis=1))),
        "reconstruction_cosine_128": float(np.mean(np.sum(source_norm * decoded128_norm, axis=1))),
        "reconstruction_cosine_64": float(np.mean(np.sum(source_norm * decoded64_norm, axis=1))),
        "knn_recall_256": knn_recall(source_norm, latent256, k),
        "knn_recall_128": knn_recall(source_norm, latent128, k),
        "knn_recall_64": knn_recall(source_norm, latent64, k),
    }


def state_dict_checksum(model: nn.Module) -> str:
    digest = sha256()
    for name, tensor in sorted(model.state_dict().items()):
        digest.update(name.encode("utf-8"))
        digest.update(np.ascontiguousarray(tensor.detach().cpu().numpy()).tobytes())
    return digest.hexdigest()


def build_training_receipt(
    *,
    model: NestedSemanticAutoencoder,
    source_snapshot_revision: str,
    row_identity_checksum: str,
    metrics: dict[str, float],
    producer_revision: str,
) -> dict[str, Any]:
    return {
        "schema": "atlas.nested-semantic-autoencoder-training-receipt.v3",
        "source_semantic_snapshot_revision": source_snapshot_revision,
        "row_identity_checksum": row_identity_checksum,
        "config": asdict(model.config),
        "architecture_revision": model.config.architecture_revision,
        "encoder_dimensions": [model.config.input_dim, model.config.hidden_dim, model.config.latent256_dim, model.config.latent128_dim],
        "model_checksum": state_dict_checksum(model),
        "metrics": metrics,
        "latent128_is_prefix_of_latent256": False,
        "latent64_is_prefix_of_latent128": True,
        "topology4d_produced_by_model": False,
        "exact_semantic_promotion_required": True,
        "canonical_authority": False,
        "producer_revision": producer_revision,
    }


def receipt_checksum(receipt: dict[str, Any]) -> str:
    encoded = json.dumps(receipt, sort_keys=True, separators=(",", ":")).encode("utf-8")
    return sha256(encoded).hexdigest()
