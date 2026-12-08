"""Experimental preference-ranking diagnostic, array builder, 4D topology projection, and O(1) linked queue.

Per AGENTS.md:
  - Preference diagnostics are not PPO/GRPO policy optimization or model training.
  - 4D topology/UMAP coordinates are derived metadata only (never identity or a retrieval vote).
  - Read-only / non-canonical (`canonicalAuthority=False`, `writesPerformed=False`, `promotionAllowed=False`).
"""

from __future__ import annotations

import hashlib
import json
import math
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Sequence

import numpy as np


@dataclass
class _ListNode:
    key: str
    value: Any
    byte_size: int
    prev: _ListNode | None = None
    next: _ListNode | None = None


class BoundedLinkedQueueV1:
    """O(1) doubly-linked FIFO/LRU queue with bounded item count and byte budget."""

    def __init__(self, *, max_items: int = 256, max_bytes: int = 1024 * 1024) -> None:
        if max_items < 1 or max_bytes < 1:
            raise ValueError("QUEUE_BOUNDS_INVALID")
        self.max_items = int(max_items)
        self.max_bytes = int(max_bytes)
        self._nodes: dict[str, _ListNode] = {}
        self._head: _ListNode | None = None
        self._tail: _ListNode | None = None
        self.total_bytes = 0

    def __len__(self) -> int:
        return len(self._nodes)

    def _unlink(self, node: _ListNode) -> None:
        if node.prev is not None:
            node.prev.next = node.next
        else:
            self._head = node.next
        if node.next is not None:
            node.next.prev = node.prev
        else:
            self._tail = node.prev
        node.prev = None
        node.next = None

    def _append_tail(self, node: _ListNode) -> None:
        node.prev = self._tail
        node.next = None
        if self._tail is not None:
            self._tail.next = node
        else:
            self._head = node
        self._tail = node

    def push_or_touch(self, key: str, value: Any, *, byte_size: int = 1) -> list[str]:
        if byte_size < 0 or byte_size > self.max_bytes:
            raise ValueError("QUEUE_ITEM_EXCEEDS_MAX_BYTES")
        evicted: list[str] = []
        existing = self._nodes.get(key)
        if existing is not None:
            self.total_bytes -= existing.byte_size
            existing.value = value
            existing.byte_size = byte_size
            self.total_bytes += byte_size
            self._unlink(existing)
            self._append_tail(existing)
        else:
            node = _ListNode(key=key, value=value, byte_size=byte_size)
            self._nodes[key] = node
            self._append_tail(node)
            self.total_bytes += byte_size

        while len(self._nodes) > self.max_items or self.total_bytes > self.max_bytes:
            oldest = self._head
            if oldest is None:
                break
            self._unlink(oldest)
            del self._nodes[oldest.key]
            self.total_bytes -= oldest.byte_size
            evicted.append(oldest.key)
        return evicted

    def pop_front(self) -> tuple[str, Any] | None:
        node = self._head
        if node is None:
            return None
        self._unlink(node)
        del self._nodes[node.key]
        self.total_bytes -= node.byte_size
        return node.key, node.value

    def keys_in_order(self) -> list[str]:
        out: list[str] = []
        cur = self._head
        while cur is not None:
            out.append(cur.key)
            cur = cur.next
        return out


def build_feature_and_topology_arrays_v1(
    rows: Sequence[Sequence[float]],
    *,
    prefer_cuml_umap: bool = False,
    projection_basis: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Build a feature matrix and 4D coordinates.

    Without a frozen basis, coordinates are batch-local diagnostics and must not
    be compared across calls. A supplied checksum-bound basis makes the derived
    coordinates comparable across batches with the same feature revision.
    """
    arr = np.ascontiguousarray(np.asarray(rows, dtype=np.float32))
    if arr.ndim != 2 or arr.shape[0] == 0 or arr.shape[1] == 0:
        raise ValueError("ARRAY_SHAPE_INVALID")
    if not np.all(np.isfinite(arr)):
        raise ValueError("ARRAY_NONFINITE")

    backend = "cpu_svd_4d"
    if prefer_cuml_umap:
        try:
            import cuml  # type: ignore  # noqa: F401
            # Live WSL2 cuML path only when explicitly reachable; CPU remains oracle.
            backend = "cuml_available_cpu_oracle"
        except ImportError:
            backend = "cpu_svd_4d_cuml_unavailable"

    if projection_basis is None:
        centered = arr - np.mean(arr, axis=0, keepdims=True)
        _u, _s, vt = np.linalg.svd(centered, full_matrices=False)
        k = min(4, vt.shape[0])
        proj = centered @ vt[:k].T
        if k < 4:
            pad = np.zeros((arr.shape[0], 4 - k), dtype=np.float32)
            topo4 = np.ascontiguousarray(np.hstack([proj, pad]), dtype=np.float32)
        else:
            topo4 = np.ascontiguousarray(proj[:, :4], dtype=np.float32)
        coordinate_frame = "BATCH_LOCAL"
        comparable_across_batches = False
        basis_revision = None
    else:
        topo4, basis_revision = apply_topology_projection_basis_v1(arr, projection_basis)
        coordinate_frame = "FROZEN_BASIS"
        comparable_across_batches = True

    return {
        "featureArray": arr,
        "topology4Array": topo4,
        "featureShape": list(arr.shape),
        "topologyShape": list(topo4.shape),
        "featureChecksum": f"sha256:{hashlib.sha256(arr.tobytes()).hexdigest()}",
        "topologyChecksum": f"sha256:{hashlib.sha256(topo4.tobytes()).hexdigest()}",
        "topologyBackend": backend,
        "coordinateFrame": coordinate_frame,
        "comparableAcrossBatches": comparable_across_batches,
        "projectionBasisRevision": basis_revision,
        "pcaProvenance": projection_basis.get("pcaProvenance") if projection_basis is not None else None,
        "derivedMetadataOnly": True,
        "canonicalAuthority": False,
        "writesPerformed": False,
    }


def _topology_basis_checksum_v1(
    *,
    feature_schema_revision: str,
    training_manifest_sha256: str,
    fit_row_count: int,
    mean: np.ndarray,
    components: np.ndarray,
) -> str:
    metadata = {
        "basisKind": "CPU_PCA4_FROZEN_BASIS",
        "featureSchemaRevision": feature_schema_revision,
        "trainingCohortRevision": training_manifest_sha256,
        "fitRowCount": fit_row_count,
        "inputDim": int(mean.shape[0]),
        "outputDim": 4,
        "signConvention": "largest-absolute-loading-positive",
    }
    digest = hashlib.sha256(json.dumps(metadata, sort_keys=True, separators=(",", ":")).encode("utf-8"))
    digest.update(np.ascontiguousarray(mean, dtype="<f4").tobytes())
    digest.update(np.ascontiguousarray(components, dtype="<f4").tobytes())
    return f"sha256:{digest.hexdigest()}"


def fit_topology_projection_basis_v1(
    rows: Sequence[Sequence[float]],
    *,
    feature_schema_revision: str,
    training_manifest_sha256: str,
) -> dict[str, Any]:
    """Fit a CPU PCA4 basis for offline evaluation; this function persists nothing.

    The manifest digest must identify the training-only fit population. The
    returned basis is a derived transform, never canonical identity or model
    hidden state, and callers must use the approved artifact flow before storage.
    """
    arr = np.ascontiguousarray(np.asarray(rows, dtype=np.float32))
    if arr.ndim != 2 or arr.shape[0] < 2 or arr.shape[1] == 0:
        raise ValueError("BASIS_FIT_SHAPE_INVALID")
    if not np.all(np.isfinite(arr)):
        raise ValueError("BASIS_FIT_NONFINITE")
    if not isinstance(feature_schema_revision, str) or not feature_schema_revision.strip():
        raise ValueError("BASIS_FEATURE_SCHEMA_REVISION_REQUIRED")
    manifest_digest = str(training_manifest_sha256).lower()
    if not manifest_digest.startswith("sha256:") or len(manifest_digest) != 71 or any(
        ch not in "0123456789abcdef" for ch in manifest_digest[7:]
    ):
        raise ValueError("BASIS_TRAINING_MANIFEST_SHA256_INVALID")

    mean = np.ascontiguousarray(arr.mean(axis=0), dtype=np.float32)
    centered = arr - mean
    _u, _s, vt = np.linalg.svd(centered, full_matrices=False)
    rank = min(4, vt.shape[0])
    components = np.zeros((4, arr.shape[1]), dtype=np.float32)
    components[:rank] = vt[:rank].astype(np.float32, copy=False)
    # PCA signs are arbitrary. Freeze a deterministic orientation in this basis.
    for component in components[:rank]:
        pivot = int(np.argmax(np.abs(component)))
        if component[pivot] < 0:
            component *= -1
    components = np.ascontiguousarray(components, dtype=np.float32)
    checksum = _topology_basis_checksum_v1(
        feature_schema_revision=feature_schema_revision.strip(),
        training_manifest_sha256=manifest_digest,
        fit_row_count=int(arr.shape[0]),
        mean=mean,
        components=components,
    )
    mean_digest = f"sha256:{hashlib.sha256(np.ascontiguousarray(mean, dtype='<f4').tobytes()).hexdigest()}"
    components_digest = f"sha256:{hashlib.sha256(np.ascontiguousarray(components, dtype='<f4').tobytes()).hexdigest()}"
    return {
        "basisKind": "CPU_PCA4_FROZEN_BASIS",
        "featureSchemaRevision": feature_schema_revision.strip(),
        "trainingCohortRevision": manifest_digest,
        "fitRowCount": int(arr.shape[0]),
        "inputDim": int(arr.shape[1]),
        "outputDim": 4,
        "signConvention": "largest-absolute-loading-positive",
        "mean": mean,
        "components": components,
        "basisRevision": checksum,
        "pcaProvenance": {
            "basisRevision": checksum,
            "trainingCohortRevision": manifest_digest,
            "meanDigest": mean_digest,
            "componentsDigest": components_digest,
        },
        "canonicalAuthority": False,
        "writesPerformed": False,
    }


def apply_topology_projection_basis_v1(
    rows: Sequence[Sequence[float]], basis: dict[str, Any]
) -> tuple[np.ndarray, str]:
    """Apply a frozen PCA4 basis and verify its digest before projecting rows."""
    arr = np.ascontiguousarray(np.asarray(rows, dtype=np.float32))
    if arr.ndim != 2 or arr.shape[0] == 0 or arr.shape[1] == 0:
        raise ValueError("PROJECTION_INPUT_SHAPE_INVALID")
    if not np.all(np.isfinite(arr)):
        raise ValueError("PROJECTION_INPUT_NONFINITE")
    if basis.get("basisKind") != "CPU_PCA4_FROZEN_BASIS" or basis.get("outputDim") != 4:
        raise ValueError("PROJECTION_BASIS_SCHEMA_INVALID")
    if basis.get("inputDim") != arr.shape[1]:
        raise ValueError("PROJECTION_BASIS_INPUT_DIM_MISMATCH")
    mean = np.ascontiguousarray(np.asarray(basis.get("mean"), dtype=np.float32))
    components = np.ascontiguousarray(np.asarray(basis.get("components"), dtype=np.float32))
    if mean.shape != (arr.shape[1],) or components.shape != (4, arr.shape[1]):
        raise ValueError("PROJECTION_BASIS_SHAPE_INVALID")
    if not np.all(np.isfinite(mean)) or not np.all(np.isfinite(components)):
        raise ValueError("PROJECTION_BASIS_NONFINITE")
    feature_revision = basis.get("featureSchemaRevision")
    manifest_digest = basis.get("trainingCohortRevision")
    fit_row_count = basis.get("fitRowCount")
    if not isinstance(feature_revision, str) or not feature_revision.strip() or not isinstance(manifest_digest, str):
        raise ValueError("PROJECTION_BASIS_PROVENANCE_MISSING")
    if not isinstance(fit_row_count, int) or fit_row_count < 2:
        raise ValueError("PROJECTION_BASIS_FIT_COUNT_INVALID")
    expected = _topology_basis_checksum_v1(
        feature_schema_revision=feature_revision,
        training_manifest_sha256=manifest_digest,
        fit_row_count=fit_row_count,
        mean=mean,
        components=components,
    )
    if basis.get("basisRevision") != expected:
        raise ValueError("PROJECTION_BASIS_CHECKSUM_MISMATCH")
    provenance = basis.get("pcaProvenance")
    expected_mean_digest = f"sha256:{hashlib.sha256(np.ascontiguousarray(mean, dtype='<f4').tobytes()).hexdigest()}"
    expected_components_digest = f"sha256:{hashlib.sha256(np.ascontiguousarray(components, dtype='<f4').tobytes()).hexdigest()}"
    if not isinstance(provenance, dict) or provenance != {
        "basisRevision": expected,
        "trainingCohortRevision": manifest_digest,
        "meanDigest": expected_mean_digest,
        "componentsDigest": expected_components_digest,
    }:
        raise ValueError("PROJECTION_BASIS_PROVENANCE_MISMATCH")
    projected = np.ascontiguousarray((arr - mean) @ components.T, dtype=np.float32)
    return projected, expected


def run_mcts_grpo_rollout_v1(
    pairs: Sequence[dict[str, Any]],
    *,
    max_simulations: int = 32,
    c_puct: float = 1.4,
) -> dict[str, Any]:
    """Run a bounded MCTS ranking diagnostic; this is not PPO/GRPO policy training."""
    if not pairs:
        return {
            "schema": "atlas.mcts-preference-diagnostic.v1",
            "status": "EMPTY_PAIRS",
            "experimentalLane": True,
            "promotionAllowed": False,
            "canonicalAuthority": False,
            "writesPerformed": False,
            "trainingRunPerformed": False,
            "policyUpdated": False,
        }
    sims = min(64, max(1, int(max_simulations)))
    queue = BoundedLinkedQueueV1(max_items=max(8, len(pairs) * 2), max_bytes=64 * 1024)

    n_actions = len(pairs)
    visits = np.zeros(n_actions, dtype=np.int32)
    value_sum = np.zeros(n_actions, dtype=np.float64)
    priors = np.full(n_actions, 1.0 / n_actions, dtype=np.float64)

    rewards = []
    for idx, pair in enumerate(pairs):
        if (
            pair.get("schema") != "atlas.verified-preference-pair.v1"
            or pair.get("rewardSource") != "INDEPENDENTLY_VERIFIED"
            or pair.get("trainingEligible") is not True
            or not str(pair.get("rewardReceiptId") or "").strip()
            or not isinstance(pair.get("evidenceRefs"), list)
            or not pair["evidenceRefs"]
        ):
            raise ValueError("PREFERENCE_PAIR_NOT_INDEPENDENTLY_VERIFIED")
        try:
            chosen_r = float(pair["chosenReward"])
            rejected_r = float(pair["rejectedReward"])
        except (KeyError, TypeError, ValueError) as exc:
            raise ValueError("VERIFIED_PAIR_REWARDS_REQUIRED") from exc
        if not (math.isfinite(chosen_r) and math.isfinite(rejected_r)):
            raise ValueError("VERIFIED_PAIR_REWARD_NOT_FINITE")
        if chosen_r < rejected_r:
            raise ValueError("VERIFIED_REWARD_ORDER_INVALID")
        margin = max(0.0, min(1.0, chosen_r - rejected_r))
        rewards.append(margin)
        queue.push_or_touch(f"pair:{idx}", {"chosen": pair.get("chosen"), "margin": margin}, byte_size=64)

    for step in range(1, sims + 1):
        sqrt_total = math.sqrt(step)
        q_vals = np.divide(value_sum, np.maximum(1, visits))
        u_vals = c_puct * priors * (sqrt_total / (1.0 + visits))
        arm = int(np.argmax(q_vals + u_vals))
        visits[arm] += 1
        value_sum[arm] += rewards[arm]
        queue.push_or_touch(f"pair:{arm}", {"visits": int(visits[arm]), "reward": rewards[arm]}, byte_size=64)

    mean_reward = float(np.mean(rewards))
    std_reward = float(np.std(rewards)) + 1e-6
    advantages = [round((r - mean_reward) / std_reward, 6) for r in rewards]
    best_arm = int(np.argmax(visits))

    return {
        "schema": "atlas.mcts-preference-diagnostic.v1",
        "status": "ROLLOUT_COMPLETE",
        "simulations": sims,
        "pairCount": n_actions,
        "bestPairIndex": best_arm,
        "visitCounts": visits.tolist(),
        "normalizedRewardMargins": advantages,
        "queueTailOrder": queue.keys_in_order(),
        "rewardSource": "INDEPENDENTLY_VERIFIED_INPUT",
        "experimentalLane": True,
        "promotionAllowed": False,
        "canonicalAuthority": False,
        "writesPerformed": False,
        "trainingRunPerformed": False,
        "policyUpdated": False,
    }


def load_grpo_pairs_jsonl(path: Path) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    for line in path.read_text(encoding="utf-8").splitlines():
        if line.strip():
            row = json.loads(line)
            if not isinstance(row, dict):
                raise ValueError("VERIFIED_PREFERENCE_ROW_OBJECT_REQUIRED")
            if (
                row.get("schema") != "atlas.verified-preference-pair.v1"
                or row.get("rewardSource") != "INDEPENDENTLY_VERIFIED"
                or row.get("trainingEligible") is not True
                or not str(row.get("rewardReceiptId") or "").strip()
                or not isinstance(row.get("evidenceRefs"), list)
                or not row["evidenceRefs"]
            ):
                raise ValueError("PREFERENCE_PAIR_NOT_INDEPENDENTLY_VERIFIED")
            rows.append(row)
    return rows
