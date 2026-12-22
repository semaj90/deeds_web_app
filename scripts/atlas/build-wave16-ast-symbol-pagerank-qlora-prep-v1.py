#!/usr/bin/env python3
"""CPU-only AST/CST/symbol graph analysis, custom PageRank/CheiRank, bounded BFS & QLoRA/Turbo8 alignment.

Zero GPU VRAM, zero DB/Neo4j/Qdrant/Valkey writes, strictly PROPOSAL_ONLY (canonicalAuthority=False).
Inputs:
  - .tmp/atlas/wave16-neo4j-graphrag-export-v1/graphrag-edges.ndjson (2,816 edges, 2,401 nodes)
  - .tmp/atlas/wave16-symbol-obo-crosswalk-v1/symbol-domain-crosswalk-full.zstd.parquet (42,872 symbols)
  - docs/reports/eg2-turbo8-serving-registry-audit-2026-12-19-v1.json
  - oak08-duplicate-conflicts-review-v1.json (fail-closed termId quarantine)
"""
from __future__ import annotations

import argparse
import hashlib
import json
from collections import Counter, defaultdict, deque
from pathlib import Path
from typing import Any

import networkx as nx
import numpy as np
import polars as pl

ROOT = Path(__file__).resolve().parents[2]
GRAPHRAG_NDJSON = ROOT / ".tmp" / "atlas" / "wave16-neo4j-graphrag-export-v1" / "graphrag-edges.ndjson"
CROSSWALK_PARQUET = ROOT / ".tmp" / "atlas" / "wave16-symbol-obo-crosswalk-v1" / "symbol-domain-crosswalk-full.zstd.parquet"
TURBO8_AUDIT = ROOT / "docs" / "reports" / "eg2-turbo8-serving-registry-audit-2026-12-19-v1.json"
OAK08_PATH = ROOT / ".tmp" / "atlas" / "wave16-oak08-post-fix-v1" / "oak08-post-fix-receipt-v2.json"
OUT_DIR = ROOT / ".tmp" / "atlas" / "wave16-ast-symbol-pagerank-qlora-prep-v1"


def custom_pagerank(nodes: list[str], edges: list[tuple[str, str]], alpha: float = 0.85, tol: float = 1e-12, max_iter: int = 200) -> tuple[dict[str, float], int, float]:
    n = len(nodes)
    if n == 0:
        return {}, 0, 0.0
    idx = {u: i for i, u in enumerate(nodes)}
    out_adj: list[list[int]] = [[] for _ in range(n)]
    out_deg = np.zeros(n, dtype=np.float64)
    for u, v in edges:
        ui, vi = idx[u], idx[v]
        out_adj[ui].append(vi)
        out_deg[ui] += 1.0
    rank = np.full(n, 1.0 / n, dtype=np.float64)
    dangling_mask = out_deg == 0.0
    base = (1.0 - alpha) / n
    iters = 0
    l1_diff = 0.0
    for it in range(1, max_iter + 1):
        new_rank = np.full(n, base, dtype=np.float64)
        dangling_mass = alpha * float(rank[dangling_mask].sum()) / n
        new_rank += dangling_mass
        for ui in range(n):
            if out_deg[ui] > 0:
                share = alpha * rank[ui] / out_deg[ui]
                for vi in out_adj[ui]:
                    new_rank[vi] += share
        l1_diff = float(np.abs(new_rank - rank).sum())
        rank = new_rank
        iters = it
        if l1_diff < tol:
            break
    assert abs(float(rank.sum()) - 1.0) < 1e-9, f"PAGERANK_SUM_DRIFT:{rank.sum()}"
    return {nodes[i]: float(rank[i]) for i in range(n)}, iters, l1_diff


def bounded_bfs_label_reachability(
    undir_adj: dict[str, set[str]],
    seed_nodes: list[str],
    target_labels: dict[str, str],
    max_depth: int = 3,
) -> dict[str, Any]:
    hop_counts: Counter[int] = Counter()
    reached_any = 0
    for s in seed_nodes[:500]:
        q: deque[tuple[str, int]] = deque([(s, 0)])
        seen = {s}
        best_hop: int | None = None
        while q:
            u, d = q.popleft()
            if u != s and u in target_labels:
                best_hop = d
                break
            if d >= max_depth:
                continue
            for v in undir_adj.get(u, ()):
                if v not in seen:
                    seen.add(v)
                    q.append((v, d + 1))
        if best_hop is not None:
            reached_any += 1
            hop_counts[best_hop] += 1
    total = min(len(seed_nodes), 500)
    return {
        "sampledSeeds": total,
        "reachedTarget": reached_any,
        "reachabilityPct": round(100.0 * reached_any / max(total, 1), 2),
        "hopCounts": {str(k): hop_counts[k] for k in sorted(hop_counts)},
        "maxDepth": max_depth,
    }


def main() -> None:
    ap = argparse.ArgumentParser(description="CPU-only AST/symbol PageRank, BFS, QLoRA & Turbo8 alignment")
    ap.add_argument("--oak08-receipt", type=Path, default=OAK08_PATH, help="OAK-08 review receipt JSON")
    args = ap.parse_args()
    oak_path: Path = args.oak08_receipt

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    if not oak_path.is_file():
        raise RuntimeError(f"OAK08_MISSING:{oak_path}")
    oak = json.loads(oak_path.read_text(encoding="utf-8"))
    conflicted = {str(c.get("termId") or c.get("id")) for c in oak.get("conflicts", []) if (c.get("termId") or c.get("id"))}
    expected_conflicts = int(oak.get("conflictCount") if oak.get("conflictCount") is not None else -1)
    if expected_conflicts < 0 or len(conflicted) < expected_conflicts:
        raise RuntimeError(f"OAK08_COUNT_MISMATCH:{len(conflicted)}<{expected_conflicts}")

    # 1. Load Neo4j GraphRAG export
    edge_rows = [json.loads(l) for l in GRAPHRAG_NDJSON.read_text(encoding="utf-8").splitlines() if l.strip()]
    G = nx.DiGraph()
    G_struct = nx.DiGraph()
    undir_struct: dict[str, set[str]] = defaultdict(set)
    node_labels: dict[str, str] = {}
    target_labels: dict[str, str] = {}
    rel_counts: Counter[str] = Counter()

    for e in edge_rows:
        u, v, rel = str(e["srcId"]), str(e["dstId"]), str(e["relType"])
        ul, vl = str(e.get("srcLabel") or ""), str(e.get("dstLabel") or "")
        node_labels[u] = ul
        node_labels[v] = vl
        rel_counts[rel] += 1
        G.add_edge(u, v, relType=rel)
        if rel in ("CALLS", "IMPORTS"):
            G_struct.add_edge(u, v, relType=rel)
            undir_struct[u].add(v)
            undir_struct[v].add(u)
        if vl in ("Concept", "AtlasFeature"):
            target_labels[v] = vl
            undir_struct[u].add(v)
            undir_struct[v].add(u)

    nodes = sorted(G.nodes())
    edges = [(u, v) for u, v in G.edges()]
    rev_edges = [(v, u) for u, v in edges]
    pr, pr_iters, pr_l1 = custom_pagerank(nodes, edges, alpha=0.85)
    cr, cr_iters, cr_l1 = custom_pagerank(nodes, rev_edges, alpha=0.85)

    # Verify against NetworkX reference on full graph
    nx_pr = nx.pagerank(G, alpha=0.85, tol=1e-12, max_iter=200)
    pr_max_diff = max(abs(pr[u] - nx_pr[u]) for u in nodes)

    # Structural CALLS|IMPORTS subgraph PageRank/CheiRank
    s_nodes = sorted(G_struct.nodes())
    s_edges = [(u, v) for u, v in G_struct.edges()]
    spr, spr_iters, _ = custom_pagerank(s_nodes, s_edges, alpha=0.85)
    scr, scr_iters, _ = custom_pagerank(s_nodes, [(v, u) for u, v in s_edges], alpha=0.85)

    wcc_sizes = sorted((len(c) for c in nx.weakly_connected_components(G)), reverse=True)
    scc_nontrivial = sum(1 for c in nx.strongly_connected_components(G) if len(c) > 1)
    label_dist = Counter(node_labels.values())

    # Bounded BFS depth<=3 from CodebaseFile/Function/Packet to Concept/AtlasFeature
    seed_nodes = sorted(u for u, lbl in node_labels.items() if lbl in ("CodebaseFile", "Function", "Packet"))
    bfs_res = bounded_bfs_label_reachability(undir_struct, seed_nodes, target_labels, max_depth=3)

    top_pr = [
        {"nodeId": u, "label": node_labels[u], "pageRank": round(pr[u], 8), "cheiRank": round(cr[u], 8), "inDeg": G.in_degree(u), "outDeg": G.out_degree(u)}
        for u in sorted(nodes, key=lambda x: -pr[x])[:10]
    ]
    top_cr = [
        {"nodeId": u, "label": node_labels[u], "cheiRank": round(cr[u], 8), "pageRank": round(pr[u], 8), "inDeg": G.in_degree(u), "outDeg": G.out_degree(u)}
        for u in sorted(nodes, key=lambda x: -cr[x])[:10]
    ]

    # 2. QLoRA / Domain-classifier split readiness from de-skewed 42,872-symbol Parquet
    df = pl.read_parquet(CROSSWALK_PARQUET)
    col_names = set(df.columns)
    dom_col = "primary_domain_concept" if "primary_domain_concept" in col_names else ("domain_concept" if "domain_concept" in col_names else None)
    file_col = "source_ref" if "source_ref" in col_names else ("source_file" if "source_file" in col_names else None)
    eligible_classes: list[dict[str, Any]] = []
    quarantined_classes: list[dict[str, Any]] = []
    quarantined_hits = 0
    if dom_col and file_col:
        grouped = (
            df.filter(pl.col(dom_col).is_not_null())
            .with_columns(pl.col(file_col).cast(pl.Utf8).str.replace(r"#.*$", "").alias("_file_key"))
            .group_by(dom_col)
            .agg([pl.len().alias("symbols"), pl.col("_file_key").n_unique().alias("files")])
            .sort("symbols", descending=True)
        )
        for row in grouped.iter_rows(named=True):
            cid = str(row[dom_col])
            if cid.startswith("ATLASEXT:"):
                continue
            entry = {"conceptId": cid, "symbols": int(row["symbols"]), "files": int(row["files"])}
            if cid in conflicted:
                quarantined_hits += int(row["symbols"])
                quarantined_classes.append(entry)
                continue
            if int(row["symbols"]) >= 50 and int(row["files"]) >= 10:
                eligible_classes.append(entry)

    # 3. Turbo8 / EG2 / TurboVec alignment gaps (exact audit readback)
    t8 = json.loads(TURBO8_AUDIT.read_text(encoding="utf-8"))
    turbo8_summary = {
        "qualified": t8["servingPair"]["qualified"],
        "servingPairFailures": t8["servingPair"]["failures"],
        "requestedWorkspaceRevision": t8["requestedWorkspaceRevision"],
        "collections": [
            {
                "collection": r["collection"],
                "dimensions": r["dimensions"],
                "workspaceRevision": r["workspaceRevision"],
                "missingBindingFieldsCount": len(r.get("missingBindingFields", [])),
                "missingBindingFields": r.get("missingBindingFields", []),
                "observedPoints": r.get("observedPoints"),
                "qualifiedRevisionPoints": r.get("qualifiedRevisionPoints"),
                "nullRevisionPoints": r.get("nullRevisionPoints"),
                "qualified": r.get("qualified"),
            }
            for r in t8.get("results", [])
        ],
    }

    report = {
        "schema": "atlas.wave16-ast-symbol-pagerank-qlora-prep.v2",
        "status": "PROPOSAL_ONLY",
        "canonicalAuthority": False,
        "writes": {"postgres": 0, "neo4j": 0, "qdrant": 0, "valkey": 0, "eg2": 0},
        "gpuAllocatedMiB": 0,
        "laneSeparationContract": {
            "semanticEqualsStructural": False,
            "semanticLane": "EG2 semantic_768 / MRL512 (Qdrant Turbo8 audit below; NOT symbol/AST/CST)",
            "structuralLane": "Tree-sitter CST / AST-grep / atlas_symbol_registry / CALLS|IMPORTS tuples (NOT semantic)",
            "graphDagMutationLane": "Neo4j/NetworkX DEPENDS_ON (16) vs PG18 Kanban DAG (3,031) + mutationClass/riskTier 0..5",
            "computeResidencyLane": "THV1 4x4x6 (160B), <=4096 ACE JSON, MLP(13D), FSM swaps, ISOQuant4/PFB1, HMM ranker",
            "manifold4DSeparateFromHypersphere": True,
        },
        "rtxSwapMlpFsmIsoquantHmmOwners": {
            "rtxFreeMiBGate": "GATED_344_MIB_FREE_WHILE_8090_RESIDENT",
            "tile4x4x6Thv1": "atlas_native_core.node encodeTensorHandle4x4x6V1/decodeTensorHandle4x4x6V1 (160B INT4, shape 0x46)",
            "acePackets4096": ".tmp/atlas/wave16-workitem-ace-packets-v1/workitem-ace-packets.json (30 packets, <=3524/4096 tokens)",
            "mlpBridge": "python/atlas_graph_runtime/eg2_mrl_latent_sparse_mlp_bridge_v1.py",
            "hmmMultiheadRanker": "python/atlas_graph_runtime/tree_node_ppr_hmm_multihead_ranker_v1.py",
            "isoquant4Indexing": [
                "python/atlas_graph_runtime/hypersphere_isoquant4_helpers_v1.py",
                "python/atlas_compute/spectral_rf_emeans_isoquant_v1.py",
            ],
            "fsmResidencyAndKvSwaps": [
                "python/atlas_compute/cutile_kv_block_swap.py",
                "sveltekit-frontend/src/lib/server/ace/adaptive-prefetch.ts",
            ],
            "cutileSimtProbes": [
                "python/atlas_cuda_cutile_simt_probe_v1.py",
                "python/atlas_cuda_cutile_simt_gemm_probe_v1.py",
            ],
        },
        "graphAnalysis": {
            "nodes": len(nodes),
            "edges": len(edges),
            "nodeLabels": dict(label_dist),
            "relCounts": dict(rel_counts),
            "wccCount": len(wcc_sizes),
            "largestWcc": wcc_sizes[0] if wcc_sizes else 0,
            "nontrivialSccs": scc_nontrivial,
            "fullGraphPageRank": {"iters": pr_iters, "l1Diff": pr_l1, "nxMaxAbsDiff": pr_max_diff},
            "fullGraphCheiRank": {"iters": cr_iters, "l1Diff": cr_l1},
            "callsImportsSubgraph": {"nodes": len(s_nodes), "edges": len(s_edges), "prIters": spr_iters, "crIters": scr_iters},
            "top10PageRank": top_pr,
            "top10CheiRank": top_cr,
            "boundedBfsLabelReachability": bfs_res,
        },
        "qloraDomainReadiness": {
            "parquetRows": df.height,
            "parquetColumns": sorted(col_names),
            "domainColumnUsed": dom_col,
            "fileColumnUsed": file_col,
            "oak08ConflictsQuarantined": len(conflicted),
            "symbolsHeldByOak08Quarantine": quarantined_hits,
            "quarantinedClassesTop": quarantined_classes[:10],
            "eligibleCleanClasses": len(eligible_classes),
            "topCleanClasses": eligible_classes[:12],
            "note": "OAK-08 conflicted termIds (e.g. ATLASDOM:retrieval/graph/gpu/test/api/cache) remain held back until human review resolves duplicates.",
        },
        "turbo8Eg2TurbovecAlignment": turbo8_summary,
    }
    raw = (json.dumps(report, indent=2) + "\n").encode("utf-8")
    (OUT_DIR / "report.json").write_bytes(raw)
    print(json.dumps({**report, "sha256": "sha256:" + hashlib.sha256(raw).hexdigest()}, indent=2))


if __name__ == "__main__":
    main()
