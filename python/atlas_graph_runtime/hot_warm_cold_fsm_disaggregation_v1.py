"""Hot/Warm/Cold query-count relevance, adaptive MLP backprop, OaKernel FSM swaps
tied to `feature_label`/`.okf`, nibble+SHA256 dequeue, Redis/Valkey residency
descriptors, centroid synthesis, and tensor disaggregation helpers (v1).

Strictly derived/advisory (`canonicalAuthority=False`, `derivedOnly=True`).
Never persists hidden thoughts, KV cache, or raw tensors to Redis/Valkey/PG18.
"""

from __future__ import annotations

from dataclasses import dataclass
from hashlib import sha256
import json
from typing import Any, Literal, Mapping, Sequence

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

from python.atlas_graph_runtime.step1_ast_obo_nibble_rpc_v1 import (
    pack_nibbles_v1,
    unpack_nibbles_v1,
)

ResidencyTierV1 = Literal["HOT", "WARM", "COLD"]
FsmStateV1 = Literal["COLD_IDLE", "WARM_PREFETCH", "HOT_RESIDENT", "DEGRADED_EVICTED"]
TransportKindV1 = Literal["fastapi", "grpc"]

_VALID_TRANSITIONS: dict[FsmStateV1, frozenset[FsmStateV1]] = {
    "COLD_IDLE": frozenset({"WARM_PREFETCH", "HOT_RESIDENT", "DEGRADED_EVICTED"}),
    "WARM_PREFETCH": frozenset({"HOT_RESIDENT", "COLD_IDLE", "DEGRADED_EVICTED"}),
    "HOT_RESIDENT": frozenset({"WARM_PREFETCH", "COLD_IDLE", "DEGRADED_EVICTED"}),
    "DEGRADED_EVICTED": frozenset({"COLD_IDLE", "WARM_PREFETCH"}),
}


def classify_hot_warm_cold_tier_v1(
    *,
    query_count: int,
    relevance_score: float,
    cache_hits: int = 0,
) -> ResidencyTierV1:
    """Deterministic Hot/Warm/Cold tiering from query count, relevance, and cache hits."""
    if query_count < 0 or cache_hits < 0:
        raise ValueError("TIER_COUNTS_MUST_BE_NON_NEGATIVE")
    if not np.isfinite(relevance_score):
        raise ValueError("RELEVANCE_SCORE_NON_FINITE")
    if (query_count >= 10 and relevance_score >= 0.70) or (cache_hits >= 8 and relevance_score >= 0.60):
        return "HOT"
    if query_count >= 2 or relevance_score >= 0.40 or cache_hits >= 2:
        return "WARM"
    return "COLD"


class AdaptiveRelevanceMlpV1(nn.Module):
    """Compact adaptive relevance MLP over 5 scalar telemetry/retrieval features."""

    def __init__(self, input_dim: int = 5, hidden_dim: int = 32, seed: int = 0xA71A5) -> None:
        super().__init__()
        torch.manual_seed(seed)
        self.net = nn.Sequential(
            nn.Linear(input_dim, hidden_dim),
            nn.GELU(),
            nn.Linear(hidden_dim, 1),
        )

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        return self.net(x).squeeze(-1)


def adaptive_backprop_step_v1(
    model: AdaptiveRelevanceMlpV1,
    optimizer: torch.optim.Optimizer,
    features: np.ndarray,
    targets: np.ndarray,
    *,
    max_grad_norm: float = 1.0,
) -> dict[str, Any]:
    """Run one bounded BCEWithLogitsLoss backprop step with gradient clipping."""
    x = torch.as_tensor(np.ascontiguousarray(features, dtype=np.float32))
    y = torch.as_tensor(np.ascontiguousarray(targets, dtype=np.float32))
    if x.ndim != 2 or x.shape[0] == 0 or x.shape[0] != y.shape[0]:
        raise ValueError("ADAPTIVE_BACKPROP_SHAPE_MISMATCH")
    if not torch.isfinite(x).all() or not torch.isfinite(y).all():
        raise ValueError("ADAPTIVE_BACKPROP_NON_FINITE")

    model.train()
    optimizer.zero_grad(set_to_none=True)
    logits = model(x)
    loss = F.binary_cross_entropy_with_logits(logits, y)
    loss.backward()
    grad_norm = float(torch.nn.utils.clip_grad_norm_(model.parameters(), max_grad_norm))
    optimizer.step()
    with torch.no_grad():
        probs = torch.sigmoid(logits)
        preds = (probs >= 0.5).float()
        acc = float((preds == (y >= 0.5).float()).float().mean().item())
    return {
        "loss": float(loss.item()),
        "gradNorm": grad_norm,
        "batchAccuracy": acc,
        "canonicalAuthority": False,
        "derivedOnly": True,
    }


@dataclass
class OaKernelFsmControllerV1:
    """Bounded FSM swap controller keyed by `feature_label`, `.okf` revision, and transport."""

    feature_label: str
    workspace_revision: str
    representation_id: str
    manifest_sha256: str
    state: FsmStateV1 = "COLD_IDLE"

    def swap(
        self,
        target_state: FsmStateV1,
        *,
        transport: TransportKindV1 = "fastapi",
        tier: ResidencyTierV1 = "WARM",
    ) -> dict[str, Any]:
        if target_state not in _VALID_TRANSITIONS.get(self.state, frozenset()):
            raise ValueError(f"INVALID_FSM_SWAP:{self.state}->{target_state}")
        prev = self.state
        self.state = target_state
        descriptor = {
            "schema": "atlas.oakernel-fsm-swap.v1",
            "featureLabel": self.feature_label,
            "workspaceRevision": self.workspace_revision,
            "representationId": self.representation_id,
            "manifestSha256": self.manifest_sha256,
            "transport": transport,
            "tier": tier,
            "fromState": prev,
            "toState": target_state,
            "kvCachePersisted": False,
            "hiddenThoughtsPersisted": False,
            "rawTensorPersisted": False,
            "canonicalAuthority": False,
        }
        descriptor["descriptorSha256"] = "sha256:" + sha256(
            json.dumps(descriptor, sort_keys=True).encode("utf-8")
        ).hexdigest()
        return descriptor


def dequeue_recommendations_to_nibble_hashmap_v1(
    recommendations: Sequence[Mapping[str, Any]],
    *,
    feature_label: str,
    workspace_revision: str,
    cache_prefix: str = "ace:residency:v1",
) -> dict[str, Any]:
    """Dequeue recommendation items into 4-bit nibbles, SHA-256 hashmap, token remap, and Valkey key."""
    nibbles: list[int] = []
    sha_hashmap: dict[str, dict[str, Any]] = {}
    token_remap: dict[str, int] = {}
    next_tok = 0

    for idx, rec in enumerate(recommendations):
        item_id = str(rec.get("id") or idx)
        score = float(rec.get("score") or 0.0)
        q_count = int(rec.get("query_count") or 0)
        hits = int(rec.get("cache_hits") or 0)
        tier = classify_hot_warm_cold_tier_v1(
            query_count=q_count, relevance_score=score, cache_hits=hits
        )
        nibble = max(0, min(15, int(round(max(0.0, min(1.0, score)) * 15.0))))
        nibbles.append(nibble)

        token_ids: list[int] = []
        for tok in rec.get("tokens") or ():
            t = str(tok)
            if t not in token_remap:
                token_remap[t] = next_tok
                next_tok += 1
            token_ids.append(token_remap[t])

        digest = sha256(f"{feature_label}:{workspace_revision}:{item_id}".encode("utf-8")).hexdigest()
        sha_hashmap[digest] = {
            "id": item_id,
            "tier": tier,
            "nibble": nibble,
            "cacheHits": hits,
            "remappedTokens": token_ids,
        }

    packed_nibbles = pack_nibbles_v1(nibbles)
    unpacked_check = unpack_nibbles_v1(packed_nibbles, len(nibbles))
    if unpacked_check != nibbles:
        raise RuntimeError("NIBBLE_ROUNDTRIP_MISMATCH")

    bundle_digest = sha256(packed_nibbles + json.dumps(sorted(sha_hashmap.keys())).encode("utf-8")).hexdigest()
    return {
        "schema": "atlas.go-retrieval-nibble-dequeue.v1",
        "featureLabel": feature_label,
        "workspaceRevision": workspace_revision,
        "valkeyKey": f"{cache_prefix}:{feature_label}:{bundle_digest[:16]}",
        "nibbleBytesHex": packed_nibbles.hex(),
        "nibbleCount": len(nibbles),
        "sha256Hashmap": sha_hashmap,
        "tokenRemap": token_remap,
        "kvCachePersisted": False,
        "hiddenThoughtsPersisted": False,
        "rawTensorPersisted": False,
        "canonicalAuthority": False,
    }


def synthesize_centroids_and_disaggregate_v1(
    vectors: np.ndarray,
    tiers: Sequence[ResidencyTierV1],
    *,
    shard_rows: int = 4,
) -> dict[str, Any]:
    """Synthesize L2 centroids per Hot/Warm/Cold tier and disaggregate into checksummed shards."""
    arr = np.ascontiguousarray(vectors, dtype=np.float32)
    if arr.ndim != 2 or arr.shape[0] == 0 or arr.shape[0] != len(tiers) or not np.isfinite(arr).all():
        raise ValueError("DISAGGREGATION_INPUT_INVALID")
    if shard_rows <= 0:
        raise ValueError("SHARD_ROWS_MUST_BE_POSITIVE")

    norms = np.linalg.norm(arr, axis=1, keepdims=True)
    unit = arr / np.where(norms > 1e-12, norms, 1.0)

    centroids: dict[str, list[float]] = {}
    for tier in ("HOT", "WARM", "COLD"):
        idx = [i for i, t in enumerate(tiers) if t == tier]
        if idx:
            mean = unit[idx].mean(axis=0)
            mn = float(np.linalg.norm(mean))
            centroids[tier] = (mean / (mn if mn > 1e-12 else 1.0)).astype(np.float32).tolist()

    shards: list[dict[str, Any]] = []
    n = unit.shape[0]
    for start in range(0, n, shard_rows):
        end = min(n, start + shard_rows)
        sub = np.ascontiguousarray(unit[start:end], dtype=np.float32)
        shards.append({
            "shardId": len(shards),
            "rowStart": start,
            "rowEnd": end,
            "rows": end - start,
            "dim": int(unit.shape[1]),
            "tiers": list(tiers[start:end]),
            "shardSha256": "sha256:" + sha256(sub.tobytes()).hexdigest(),
        })

    return {
        "schema": "atlas.centroid-disaggregation.v1",
        "centroidsByTier": centroids,
        "shardCount": len(shards),
        "shards": shards,
        "canonicalAuthority": False,
        "derivedOnly": True,
    }


_HMM_STATE_PRIORITY: dict[str, int] = {
    "HOT_RESIDENT": 3,
    "RERANK_EXPAND": 2,
    "WARM_PREFETCH": 1,
    "COLD_IDLE": 0,
}


def select_active_compressed_partitions_by_hmm_v1(
    partitions: Sequence[Mapping[str, Any]],
    *,
    hmm_state: str,
    memory_budget_bytes: int,
) -> dict[str, Any]:
    """Select only small, relevant compressed partitions fitting `memory_budget_bytes`."""
    if memory_budget_bytes < 0:
        raise ValueError("MEMORY_BUDGET_MUST_BE_NON_NEGATIVE")
    min_prio = 2 if hmm_state in ("HOT_RESIDENT", "RERANK_EXPAND") else (1 if hmm_state == "WARM_PREFETCH" else 0)
    ranked = sorted(
        partitions,
        key=lambda p: (
            -_HMM_STATE_PRIORITY.get(str(p.get("hmmState") or "COLD_IDLE"), 0),
            -float(p.get("relevance") or 0.0),
            int(p.get("packedBytes") or 0),
            str(p.get("partitionId") or ""),
        ),
    )
    loaded: list[dict[str, Any]] = []
    skipped: list[str] = []
    used_bytes = 0
    for p in ranked:
        pid = str(p.get("partitionId") or "")
        prio = _HMM_STATE_PRIORITY.get(str(p.get("hmmState") or "COLD_IDLE"), 0)
        p_bytes = int(p.get("packedBytes") or 0)
        if prio < min_prio or p_bytes <= 0 or used_bytes + p_bytes > memory_budget_bytes:
            skipped.append(pid)
            continue
        used_bytes += p_bytes
        loaded.append({
            "partitionId": pid,
            "hmmState": p.get("hmmState"),
            "representationId": p.get("representationId"),
            "packedBytes": p_bytes,
            "shardSha256": p.get("shardSha256"),
        })
    return {
        "schema": "atlas.hmm-compressed-partition-load-plan.v1",
        "hmmState": hmm_state,
        "memoryBudgetBytes": memory_budget_bytes,
        "usedBytes": used_bytes,
        "loadedPartitions": loaded,
        "skippedPartitionIds": skipped,
        "canonicalAuthority": False,
        "derivedOnly": True,
    }
