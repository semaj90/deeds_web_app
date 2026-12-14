from __future__ import annotations

from collections import defaultdict
from itertools import combinations
from typing import Any

import networkx as nx
import numpy as np
from sklearn.cluster import KMeans
from sklearn.decomposition import PCA

from schemas import BridgeCard, ClusterCard, ManifoldSynthesisRequest

try:
    from cuml import KMeans as CuKMeans  # type: ignore
    from cuml.manifold import UMAP as CuUMAP  # type: ignore

    HAS_CUML = True
except Exception:
    HAS_CUML = False


def _to_np(vectors: list[list[float]]) -> np.ndarray:
    return np.asarray(vectors, dtype=np.float32)


def _reduce_to_4d(vectors: np.ndarray, use_umap: bool) -> tuple[str, np.ndarray]:
    if HAS_CUML and use_umap:
        try:
            reducer = CuUMAP(n_components=4, n_neighbors=min(15, max(2, vectors.shape[0] - 1)))
            reduced = reducer.fit_transform(vectors)
            return "cuml-umap", np.asarray(reduced, dtype=np.float32)
        except Exception:
            pass

    pca = PCA(n_components=min(4, vectors.shape[1], vectors.shape[0]))
    reduced = pca.fit_transform(vectors)
    if reduced.shape[1] < 4:
        pad = np.zeros((reduced.shape[0], 4 - reduced.shape[1]), dtype=np.float32)
        reduced = np.concatenate([reduced.astype(np.float32), pad], axis=1)
    return "pca-fallback", reduced.astype(np.float32)


def _cluster(vectors: np.ndarray, k: int) -> tuple[str, np.ndarray]:
    k = max(1, min(k, vectors.shape[0]))

    if HAS_CUML:
        try:
            model = CuKMeans(n_clusters=k, random_state=42)
            labels = model.fit_predict(vectors)
            return "cuml-kmeans", np.asarray(labels, dtype=np.int32)
        except Exception:
            pass

    model = KMeans(n_clusters=k, random_state=42, n_init=10)
    labels = model.fit_predict(vectors)
    return "sklearn-kmeans", labels.astype(np.int32)


def _edge_cut_score(cluster_members: set[str], edges: list[tuple[str, str]]) -> float:
    if not edges:
        return 0.0

    cut = 0
    total = 0
    for s, t in edges:
        total += 1
        if (s in cluster_members) ^ (t in cluster_members):
            cut += 1

    return float(cut / max(total, 1))


def _build_bridge_cards(
    labels_by_node: dict[str, int],
    edges: list[tuple[str, str]],
    manifold_by_node: dict[str, np.ndarray],
) -> list[BridgeCard]:
    bridges: dict[tuple[int, int], set[str]] = defaultdict(set)

    for s, t in edges:
        ls = labels_by_node.get(s)
        lt = labels_by_node.get(t)
        if ls is None or lt is None or ls == lt:
            continue
        key = (min(ls, lt), max(ls, lt))
        bridges[key].update([s, t])

    cards: list[BridgeCard] = []
    for (a, b), nodes in bridges.items():
        cluster_a = [n for n, c in labels_by_node.items() if c == a]
        cluster_b = [n for n, c in labels_by_node.items() if c == b]

        if not cluster_a or not cluster_b:
            continue

        centroid_a = np.mean([manifold_by_node[n] for n in cluster_a], axis=0)
        centroid_b = np.mean([manifold_by_node[n] for n in cluster_b], axis=0)
        semantic_distance = float(np.linalg.norm(centroid_a - centroid_b))

        cards.append(
            BridgeCard(
                source_cluster=f"cluster_{a}",
                target_cluster=f"cluster_{b}",
                bridge_nodes=sorted(nodes),
                semantic_distance=semantic_distance,
            )
        )

    return cards


def manifold_synthesis(req: ManifoldSynthesisRequest) -> tuple[str, str, dict[str, tuple[float, float, float, float]], list[ClusterCard], list[BridgeCard]]:
    if len(req.node_ids) != len(req.vectors):
        raise ValueError("node_ids and vectors length mismatch")

    vectors = _to_np(req.vectors)
    manifold_backend, reduced = _reduce_to_4d(vectors, req.use_umap)
    cluster_backend, labels = _cluster(reduced, req.cluster_count)

    node_manifold4d = {
        node_id: (float(v[0]), float(v[1]), float(v[2]), float(v[3]))
        for node_id, v in zip(req.node_ids, reduced)
    }

    labels_by_node = {node_id: int(label) for node_id, label in zip(req.node_ids, labels)}
    manifolds_by_node = {node_id: reduced[i] for i, node_id in enumerate(req.node_ids)}

    edge_pairs = [(e.source, e.target) for e in req.edges]

    cluster_cards: list[ClusterCard] = []
    unique_labels = sorted(set(int(x) for x in labels.tolist()))
    for label in unique_labels:
        members = [n for n in req.node_ids if labels_by_node[n] == label]
        member_set = set(members)
        member_vectors = np.asarray([manifolds_by_node[n] for n in members], dtype=np.float32)
        centroid = np.mean(member_vectors, axis=0)

        authority_mean = float(np.mean([req.authority_scores.get(n, 0.0) for n in members])) if members else 0.0
        recency_mean = float(np.mean([req.recency_scores.get(n, 0.0) for n in members])) if members else 0.0

        cluster_cards.append(
            ClusterCard(
                cluster_id=f"cluster_{label}",
                members=members,
                centroid=centroid.tolist(),
                manifold4d_centroid=(float(centroid[0]), float(centroid[1]), float(centroid[2]), float(centroid[3])),
                authority_mean=authority_mean,
                recency_mean=recency_mean,
                edge_cut_score=_edge_cut_score(member_set, edge_pairs),
            )
        )

    # Graph-aware overlay (community hint) using lightweight fallback.
    if edge_pairs:
        g = nx.Graph()
        g.add_nodes_from(req.node_ids)
        g.add_edges_from(edge_pairs)
        _ = list(nx.connected_components(g))

    bridge_cards = _build_bridge_cards(labels_by_node, edge_pairs, manifolds_by_node)

    return cluster_backend, manifold_backend, node_manifold4d, cluster_cards, bridge_cards
