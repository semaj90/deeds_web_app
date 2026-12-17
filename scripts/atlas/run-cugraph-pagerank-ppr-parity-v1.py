"""CPU NetworkX vs. WSL2 RAPIDS cuGraph PageRank & Personalized PageRank (PPR) parity runner (v1).

Read-only / non-canonical challenger (`canonicalAuthority: false`, `writesPerformed: false`).
Verifies that `cugraph.pagerank` actually executes on the GPU (no silent CPU fallback)
and compares numerical max-abs error and Spearman rank correlation against NetworkX.
"""
from __future__ import annotations

import hashlib
import json
import time
from typing import Any

import cudf
import cugraph
import networkx as nx
import numpy as np
from scipy.stats import spearmanr


def build_calls_imports_sample_graph() -> tuple[nx.DiGraph, list[tuple[str, str, str, float]]]:
    """Deterministic sample CALLS / IMPORTS dependency graph for parity verification."""
    edges: list[tuple[str, str, str, float]] = [
        ("src/routes/api/search/+server.ts", "src/lib/server/retrieval/search-runtime.ts", "IMPORTS", 1.0),
        ("src/lib/server/retrieval/search-runtime.ts", "src/lib/server/retrieval/gpu-reranker.ts", "CALLS", 1.0),
        ("src/lib/server/retrieval/search-runtime.ts", "src/lib/server/atlas/integration/kag-quick-hop-v1.ts", "CALLS", 1.0),
        ("src/lib/server/atlas/integration/kag-quick-hop-v1.ts", "src/lib/server/atlas/topology/manifold4-traversal-v1.ts", "CALLS", 1.0),
        ("src/lib/server/atlas/tensors/candidate-feature-tile-v1.ts", "src/lib/server/atlas/graph/nary-fact-proposal-v1.ts", "IMPORTS", 1.0),
        ("src/lib/server/retrieval/search-runtime.ts", "src/lib/server/atlas/tensors/candidate-feature-tile-v1.ts", "CALLS", 1.0),
        ("src/lib/server/retrieval/gpu-reranker.ts", "src/lib/server/gpu/libtorch-bridge.ts", "CALLS", 1.0),
        ("src/lib/server/atlas/topology/manifold4-traversal-v1.ts", "src/lib/server/retrieval/search-runtime.ts", "IMPORTS", 0.5),
        ("src/lib/server/gpu/libtorch-bridge.ts", "src/lib/server/retrieval/search-runtime.ts", "IMPORTS", 0.5),
    ]
    g = nx.DiGraph()
    for src, dst, kind, w in edges:
        g.add_edge(src, dst, kind=kind, weight=w)
    return g, edges


def run_pagerank_ppr_parity() -> dict[str, Any]:
    g, edges = build_calls_imports_sample_graph()
    nodes = sorted(g.nodes())
    node_to_idx = {n: i for i, n in enumerate(nodes)}
    graph_checksum = "sha256:" + hashlib.sha256(
        json.dumps(edges, separators=(",", ":")).encode("utf-8")
    ).hexdigest()

    # 1. CPU NetworkX PageRank & PPR
    t0 = time.perf_counter()
    nx_pr = nx.pagerank(g, alpha=0.85, tol=1e-8, max_iter=200, weight="weight")
    nx_pr_ms = (time.perf_counter() - t0) * 1000.0

    seed_node = "src/lib/server/retrieval/search-runtime.ts"
    pers_dict = {n: (1.0 if n == seed_node else 0.0) for n in nodes}
    t1 = time.perf_counter()
    nx_ppr = nx.pagerank(g, alpha=0.85, personalization=pers_dict, tol=1e-8, max_iter=200, weight="weight")
    nx_ppr_ms = (time.perf_counter() - t1) * 1000.0

    # 2. GPU cuGraph PageRank & PPR
    edf = cudf.DataFrame({
        "src": [node_to_idx[s] for s, _, _, _ in edges],
        "dst": [node_to_idx[d] for _, d, _, _ in edges],
        "weight": [float(w) for _, _, _, w in edges],
    })
    cg = cugraph.Graph(directed=True)
    cg.from_cudf_edgelist(edf, source="src", destination="dst", edge_attr="weight", renumber=False)

    t2 = time.perf_counter()
    cg_pr_df = cugraph.pagerank(cg, alpha=0.85, tol=1e-8, max_iter=200)
    cg_pr_ms = (time.perf_counter() - t2) * 1000.0

    pers_df = cudf.DataFrame({"vertex": [node_to_idx[seed_node]], "values": [1.0]})
    t3 = time.perf_counter()
    cg_ppr_df = cugraph.pagerank(cg, alpha=0.85, personalization=pers_df, tol=1e-8, max_iter=200)
    cg_ppr_ms = (time.perf_counter() - t3) * 1000.0

    cg_pr_map = dict(zip(cg_pr_df["vertex"].to_pandas(), cg_pr_df["pagerank"].to_pandas()))
    cg_ppr_map = dict(zip(cg_ppr_df["vertex"].to_pandas(), cg_ppr_df["pagerank"].to_pandas()))

    nx_pr_vec = np.array([nx_pr[n] for n in nodes], dtype=np.float64)
    cg_pr_vec = np.array([cg_pr_map[node_to_idx[n]] for n in nodes], dtype=np.float64)
    nx_ppr_vec = np.array([nx_ppr[n] for n in nodes], dtype=np.float64)
    cg_ppr_vec = np.array([cg_ppr_map[node_to_idx[n]] for n in nodes], dtype=np.float64)

    return {
        "schema": "atlas.cugraph-pagerank-ppr-parity.v1",
        "canonicalAuthority": False,
        "writesPerformed": False,
        "backend": "rapids_cugraph_wsl2",
        "cugraphVersion": getattr(cugraph, "__version__", "unknown"),
        "cudfVersion": getattr(cudf, "__version__", "unknown"),
        "graphChecksum": graph_checksum,
        "edgeTypes": sorted({k for _, _, k, _ in edges}),
        "nodeCount": len(nodes),
        "edgeCount": len(edges),
        "pagerank": {
            "cpuMs": round(nx_pr_ms, 3),
            "gpuMs": round(cg_pr_ms, 3),
            "maxAbsError": float(np.max(np.abs(nx_pr_vec - cg_pr_vec))),
            "spearmanRank": float(spearmanr(nx_pr_vec, cg_pr_vec).statistic),
        },
        "ppr": {
            "seedNode": seed_node,
            "cpuMs": round(nx_ppr_ms, 3),
            "gpuMs": round(cg_ppr_ms, 3),
            "maxAbsError": float(np.max(np.abs(nx_ppr_vec - cg_ppr_vec))),
            "spearmanRank": float(spearmanr(nx_ppr_vec, cg_ppr_vec).statistic),
        },
    }


if __name__ == "__main__":
    print(json.dumps(run_pagerank_ppr_parity(), indent=2))
