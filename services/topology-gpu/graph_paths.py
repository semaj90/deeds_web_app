from __future__ import annotations

from dataclasses import dataclass
from heapq import nlargest
from typing import Iterable

import networkx as nx

from schemas import PathScoreBreakdown, ScoredPath, SemanticPathSynthesisRequest


@dataclass
class GraphContext:
    graph: nx.Graph
    backend: str


def _safe_mean(values: Iterable[float]) -> float:
    vals = list(values)
    return float(sum(vals) / len(vals)) if vals else 0.0


def _build_graph(req: SemanticPathSynthesisRequest) -> GraphContext:
    g = nx.Graph()
    for edge in req.edges:
        g.add_edge(edge.source, edge.target, weight=edge.weight)

    # This service owns NetworkX path enumeration and personalized PageRank.
    # The dedicated RAPIDS runtime is the only owner that may report cuGraph
    # execution; merely constructing a cuDF frame is not GPU computation.
    return GraphContext(graph=g, backend="networkx")


def _edge_list_from_nodes(nodes: list[str]) -> list[str]:
    return [f"{nodes[i]}->{nodes[i + 1]}" for i in range(len(nodes) - 1)]


def _score_path(req: SemanticPathSynthesisRequest, path_nodes: list[str], ppr: dict[str, float]) -> PathScoreBreakdown:
    # Stage-1 score(path) =
    # 0.35 * structuralConnectivity
    # + 0.30 * semanticSimilarity
    # + 0.15 * authority
    # + 0.10 * recency
    # + 0.10 * testCoverage
    structural = _safe_mean(ppr.get(n, 0.0) for n in path_nodes)
    semantic = _safe_mean(req.vector_scores.get(n, 0.0) for n in path_nodes)
    authority = _safe_mean(req.authority_scores.get(n, 0.0) for n in path_nodes)
    recency = _safe_mean(req.recency_scores.get(n, 0.0) for n in path_nodes)
    test_coverage = _safe_mean(req.test_coverage_scores.get(n, 0.0) for n in path_nodes)

    final = (
        0.35 * structural
        + 0.30 * semantic
        + 0.15 * authority
        + 0.10 * recency
        + 0.10 * test_coverage
    )

    return PathScoreBreakdown(
        structural_connectivity=float(structural),
        semantic_similarity=float(semantic),
        authority=float(authority),
        recency=float(recency),
        test_coverage=float(test_coverage),
        final_score=float(final),
    )


def _pagerank_with_seeds(graph: nx.Graph, seeds: list[str]) -> dict[str, float]:
    if graph.number_of_nodes() == 0:
        return {}

    personalization = {n: 0.0 for n in graph.nodes}
    if seeds:
        seed_weight = 1.0 / len(seeds)
        for s in seeds:
            if s in personalization:
                personalization[s] = seed_weight
    else:
        uniform_weight = 1.0 / graph.number_of_nodes()
        for n in personalization:
            personalization[n] = uniform_weight

    return nx.pagerank(graph, personalization=personalization, alpha=0.85, weight="weight")


def _enumerate_paths(graph: nx.Graph, seeds: list[str], targets: list[str], max_hops: int, max_paths: int) -> list[list[str]]:
    candidate_paths: list[list[str]] = []

    if not seeds:
        return candidate_paths

    if not targets:
        # BFS-style structural discovery from seeds when no explicit target is provided.
        for s in seeds:
            if s not in graph:
                continue
            bfs_nodes = list(nx.bfs_tree(graph, s, depth_limit=max_hops).nodes())
            if len(bfs_nodes) > 1:
                candidate_paths.append(bfs_nodes)
        return candidate_paths[:max_paths]

    for s in seeds:
        if s not in graph:
            continue
        for t in targets:
            if t not in graph or s == t:
                continue
            try:
                # SSSP (Dijkstra) anchor.
                shortest = nx.shortest_path(graph, s, t, weight="weight")
                if len(shortest) - 1 <= max_hops:
                    candidate_paths.append(shortest)

                # k-shortest path expansion for diversity.
                gen = nx.shortest_simple_paths(graph, s, t, weight="weight")
                k = 0
                for path in gen:
                    if len(path) - 1 > max_hops:
                        continue
                    candidate_paths.append(path)
                    k += 1
                    if k >= 3:
                        break
            except (nx.NetworkXNoPath, nx.NodeNotFound):
                continue

            if len(candidate_paths) >= max_paths * 3:
                break

    return candidate_paths


def semantic_path_synthesis(req: SemanticPathSynthesisRequest) -> tuple[str, list[ScoredPath]]:
    context = _build_graph(req)
    graph = context.graph

    if graph.number_of_nodes() == 0:
        return context.backend, []

    ppr = _pagerank_with_seeds(graph, req.seed_nodes)
    paths = _enumerate_paths(
        graph=graph,
        seeds=req.seed_nodes,
        targets=req.target_nodes,
        max_hops=req.max_hops,
        max_paths=req.max_paths,
    )

    scored: list[ScoredPath] = []
    for p in paths:
        breakdown = _score_path(req, p, ppr)
        scored.append(ScoredPath(nodes=p, edges=_edge_list_from_nodes(p), breakdown=breakdown))

    return context.backend, nlargest(req.max_paths, scored, key=lambda x: x.breakdown.final_score)
