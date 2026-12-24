"""CPU KMeans candidate suggestions for the NLP sidecar.

Groups caller-supplied vectors and lists, for each item, its nearest neighbours inside the same
group. Suggestions only: no writes, no identity, no ranking authority. The production KMeans
executor remains cuVS (`atlas_compute/cluster_softmax.py`).
"""
from __future__ import annotations

import hashlib
import json
from typing import Any

import numpy as np
from pydantic import BaseModel, Field

SCHEMA = "atlas.kmeans-candidates.v1"
MAX_ITEMS = 2000


class Item(BaseModel):
    id: str = Field(..., min_length=1, max_length=256)
    vector: list[float] = Field(..., min_length=2, max_length=768)


class ClusterCandidatesRequest(BaseModel):
    items: list[Item] = Field(..., min_length=2, max_length=MAX_ITEMS)
    k: int = Field(..., ge=2, le=64)
    top_n: int = Field(5, ge=1, le=20)
    seed: int = Field(42, ge=0, le=2**31 - 1)


def cluster_candidates(request: ClusterCandidatesRequest) -> dict[str, Any]:
    """Deterministic for the same items in any order. Raises ValueError on unusable input."""
    from sklearn.cluster import KMeans

    items = sorted(request.items, key=lambda item: item.id)
    ids = [item.id for item in items]
    if len(set(ids)) != len(ids):
        raise ValueError("duplicate item id")
    if len({len(item.vector) for item in items}) != 1:
        raise ValueError("vectors differ in length")
    if request.k > len(items):
        raise ValueError("k exceeds item count")
    matrix = np.asarray([item.vector for item in items], dtype=np.float32)
    norms = np.linalg.norm(matrix, axis=1)
    if not np.isfinite(matrix).all() or (norms == 0).any():
        raise ValueError("vectors must be finite and non-zero")
    matrix = matrix / norms[:, None]

    model = KMeans(n_clusters=request.k, n_init=10, random_state=request.seed).fit(matrix)
    # Number clusters by their first member so labels do not depend on fit order.
    order: dict[int, int] = {}
    for label in model.labels_:
        order.setdefault(int(label), len(order))
    labels = np.array([order[int(label)] for label in model.labels_])
    centers = np.empty((len(order), matrix.shape[1]), dtype=np.float32)
    for old, new in order.items():
        centers[new] = model.cluster_centers_[old]
    similarity = matrix @ matrix.T

    results = []
    for index, item_id in enumerate(ids):
        peers = np.flatnonzero(labels == labels[index])
        peers = peers[peers != index]
        ranked = sorted(peers, key=lambda j: (-float(similarity[index, j]), ids[j]))[: request.top_n]
        results.append({
            "id": item_id,
            "cluster": int(labels[index]),
            "centroid_distance": round(float(np.linalg.norm(matrix[index] - centers[labels[index]])), 6),
            "candidates": [{"id": ids[j], "cosine": round(float(similarity[index, j]), 6)} for j in ranked],
        })
    digest = hashlib.sha256(json.dumps([ids, matrix.round(6).tolist()]).encode("utf-8")).hexdigest()
    return {
        "schema": SCHEMA,
        "canonical_authority": False,
        "executor": "sklearn-cpu",
        "input_sha256": "sha256:" + digest,
        "k": request.k,
        "clusters_used": len(order),
        "seed": request.seed,
        "results": results,
    }
