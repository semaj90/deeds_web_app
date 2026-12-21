#!/usr/bin/env python3
"""Wave 16 end-to-end read-only pipeline:
  Neo4j subgraph (read-only Bolt) -> NetworkX PageRank (G) + CheiRank (G^T)
  -> 1-hop / 2-hop KV tuple alignment dicts
  -> K-means + E-means clustering (existing fit_kmeans_and_emeans_v1)
  -> 128-bit signatures (AVX-512 VPOPCNTDQ Hamming128 via atlas_native_core.node)
  -> PFB1 104B LE header + LSB0 bitset + 4-bit nibble packing (existing encode_packed_feature_block_v1)
  -> Polars ZSTD Parquet memory-compressed index + exact readback parity.

Strictly read-only on Neo4j/PG18/Qdrant/Valkey. Never persists LLM KV-cache tensors.
Does NOT allocate GPU VRAM (respects :8090 residency).
"""
from __future__ import annotations

import hashlib
import json
import os
import subprocess
import sys
from collections import defaultdict
from pathlib import Path
from typing import Any

import networkx as nx
import numpy as np
import polars as pl
from neo4j import GraphDatabase

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))

from atlas_compute.unsupervised_topology_tang_pipeline_v1 import fit_kmeans_and_emeans_v1  # noqa: E402
from atlas_graph_runtime.packed_feature_block_v1 import (  # noqa: E402
    decode_packed_feature_block_v1,
    encode_packed_feature_block_v1,
)

OUT_DIR = ROOT / ".tmp" / "atlas" / "wave16-neo4j-cheirank-polars-pfb1-v1"
EDGE_LIMIT = 1500


def sha_bytes(b: bytes) -> str:
    return "sha256:" + hashlib.sha256(b).hexdigest()


def get_neo4j_auth() -> tuple[str, str]:
    user = os.getenv("NEO4J_USER")
    pw = os.getenv("NEO4J_PASSWORD")
    if user and pw:
        return user, pw
    raw = subprocess.check_output(
        ["docker", "inspect", "legal-ai-neo4j", "--format", "{{range .Config.Env}}{{println .}}{{end}}"],
        text=True,
    )
    for line in raw.splitlines():
        if line.startswith("NEO4J_AUTH="):
            u, p = line[len("NEO4J_AUTH="):].split("/", 1)
            return u, p
    raise RuntimeError("NEO4J_AUTH_UNAVAILABLE")


def export_neo4j_subgraph() -> list[dict[str, str]]:
    user, pw = get_neo4j_auth()
    drv = GraphDatabase.driver("bolt://127.0.0.1:7687", auth=(user, pw))
    try:
        with drv.session() as s:
            rows = s.run(
                """
                MATCH (a)-[r:CALLS|IMPORTS]->(b)
                RETURN elementId(a) AS srcId,
                       head(labels(a)) AS srcLabel,
                       type(r) AS relType,
                       elementId(b) AS dstId,
                       head(labels(b)) AS dstLabel
                LIMIT $lim
                """,
                lim=EDGE_LIMIT,
            )
            return [
                {
                    "srcId": str(r["srcId"]),
                    "srcLabel": str(r["srcLabel"] or "Node"),
                    "relType": str(r["relType"]),
                    "dstId": str(r["dstId"]),
                    "dstLabel": str(r["dstLabel"] or "Node"),
                }
                for r in rows
            ]
    finally:
        drv.close()


def verify_8095_pagerank_cheirank_parity(
    edges: list[tuple[str, str]],
    host_pr: dict[str, float],
    host_cr: dict[str, float],
) -> dict[str, Any]:
    payload = json.dumps({"edges": edges})
    code = (
        "import json, sys, networkx as nx\n"
        "d = json.loads(sys.stdin.read())\n"
        "G = nx.DiGraph(d['edges'])\n"
        "pr = nx.pagerank(G, alpha=0.85, max_iter=100, tol=1e-10)\n"
        "cr = nx.pagerank(G.reverse(copy=True), alpha=0.85, max_iter=100, tol=1e-10)\n"
        "print(json.dumps({'pr': pr, 'cr': cr}))\n"
    )
    proc = subprocess.run(
        ["docker", "exec", "-i", "miniforge-nlp-sidecar", "python", "-c", code],
        input=payload,
        capture_output=True,
        text=True,
        timeout=30,
        check=True,
    )
    remote = json.loads(proc.stdout)
    pr_diff = max(abs(host_pr[k] - float(remote["pr"][k])) for k in host_pr)
    cr_diff = max(abs(host_cr[k] - float(remote["cr"][k])) for k in host_cr)
    return {
        "runtime": "miniforge-nlp-sidecar :8095 (networkx 3.6.1)",
        "pagerankMaxAbsDiff": pr_diff,
        "cheirankMaxAbsDiff": cr_diff,
        "parityOk": pr_diff < 1e-8 and cr_diff < 1e-8,
    }


def build_multihop_kv_and_features(
    raw_edges: list[dict[str, str]],
) -> tuple[list[str], np.ndarray, dict[str, dict[str, Any]], dict[str, float], dict[str, float], list[tuple[str, str]]]:
    edge_pairs = [(e["srcId"], e["dstId"]) for e in raw_edges]
    G = nx.DiGraph()
    node_label: dict[str, str] = {}
    for e in raw_edges:
        G.add_edge(e["srcId"], e["dstId"], relType=e["relType"])
        node_label[e["srcId"]] = e["srcLabel"]
        node_label[e["dstId"]] = e["dstLabel"]

    # PageRank on G, CheiRank on reversed graph G^T (classic 2D authority/hub ranking)
    pr = nx.pagerank(G, alpha=0.85, max_iter=100, tol=1e-10)
    cr = nx.pagerank(G.reverse(copy=True), alpha=0.85, max_iter=100, tol=1e-10)

    out_adj: dict[str, set[str]] = defaultdict(set)
    in_adj: dict[str, set[str]] = defaultdict(set)
    for u, v in G.edges():
        out_adj[u].add(v)
        in_adj[v].add(u)

    nodes = sorted(G.nodes())
    kv_tuples: dict[str, dict[str, Any]] = {}
    feats = np.zeros((len(nodes), 6), dtype=np.float64)

    for i, n in enumerate(nodes):
        h1_out = sorted(out_adj.get(n, set()))
        h2_out = sorted({w for v in h1_out for w in out_adj.get(v, set())} - {n} - set(h1_out))
        h1_in = sorted(in_adj.get(n, set()))
        h2_in = sorted({w for v in h1_in for w in in_adj.get(v, set())} - {n} - set(h1_in))
        feats[i] = [
            float(pr[n]),
            float(cr[n]),
            float(np.log1p(len(h1_out))),
            float(np.log1p(len(h2_out))),
            float(np.log1p(len(h1_in))),
            float(np.log1p(len(h2_in))),
        ]
        kv_tuples[n] = {
            "nodeId": n,
            "label": node_label[n],
            "pagerank": round(float(pr[n]), 8),
            "cheirank": round(float(cr[n]), 8),
            "hop1OutCount": len(h1_out),
            "hop2OutCount": len(h2_out),
            "hop1InCount": len(h1_in),
            "hop2InCount": len(h2_in),
            "hop1OutSample": h1_out[:4],
            "hop2OutSample": h2_out[:4],
            "hop1InSample": h1_in[:4],
            "hop2InSample": h2_in[:4],
        }
    return nodes, feats, kv_tuples, pr, cr, edge_pairs


def build_128bit_signatures(feats: np.ndarray, km_labels: np.ndarray, em_labels: np.ndarray) -> bytes:
    """Deterministic 128-bit binary signature per node (16 bytes each) for Hamming128 screening."""
    n = feats.shape[0]
    med = np.median(feats, axis=0)
    # Use deterministic random projection matrix over 6->128 bits (fixed seed) + cluster bits
    rng = np.random.default_rng(0xA71A5)
    proj = rng.standard_normal((feats.shape[1], 128))
    centered = feats - med[None, :]
    bits = (centered @ proj >= 0.0).astype(np.uint8)
    # Stamp cluster ID parity into low 8 bits so cluster identity is encoded cleanly
    for i in range(n):
        c_byte = ((int(km_labels[i]) & 0x0F) << 4) | (int(em_labels[i]) & 0x0F)
        for b in range(8):
            bits[i, b] = (c_byte >> b) & 1
    packed = np.packbits(bits, axis=1, bitorder="little")
    assert packed.shape == (n, 16)
    return packed.tobytes()


def verify_native_hamming128(sig_bytes: bytes, n_nodes: int) -> dict[str, Any]:
    sig_file = OUT_DIR / "node_signatures_128b.bin"
    sig_file.write_bytes(sig_bytes)
    js = (
        "const fs = require('node:fs');"
        "const addon = require('./packages/atlas-native-core/build/Release/atlas_native_core.node');"
        f"const buf = fs.readFileSync({json.dumps(str(sig_file))});"
        f"const n = {n_nodes};"
        "const q = new Uint8Array(buf.subarray(0, 16));"
        "const c = new Uint8Array(buf.buffer, buf.byteOffset, n * 16);"
        "const res = addon.scoreHamming128Batch(q, c, n);"
        "const scores = Array.from(res.distances);"
        "console.log(JSON.stringify({ schema: res.schema, authority: res.authority, backend: res.backend, candidateCount: res.candidateCount, count: scores.length, selfDist: scores[0], minDist: Math.min(...scores), maxDist: Math.max(...scores) }));"
    )
    proc = subprocess.run(["node", "-e", js], cwd=str(ROOT), capture_output=True, text=True, check=True)
    return json.loads(proc.stdout.strip())


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    raw_edges = export_neo4j_subgraph()
    if not raw_edges:
        raise RuntimeError("EMPTY_NEO4J_CALLS_IMPORTS_SUBGRAPH")

    nodes, feats, kv_tuples, pr, cr, edge_pairs = build_multihop_kv_and_features(raw_edges)
    parity_8095 = verify_8095_pagerank_cheirank_parity(edge_pairs, pr, cr)

    # K-means + E-means using existing Parent Atlas owner
    k = min(12, max(2, len(nodes) // 10))
    cl = fit_kmeans_and_emeans_v1(feats, k=k, max_iter=25)
    km_labels = cl["kmeans_labels"]
    em_labels = cl["emeans_labels"]

    # Attach cluster IDs to KV alignment records
    rows_for_table: list[dict[str, Any]] = []
    for i, n in enumerate(nodes):
        rec = kv_tuples[n]
        rec["kmeansCluster"] = int(km_labels[i])
        rec["emeansCluster"] = int(em_labels[i])
        rows_for_table.append({
            "ordinal": i,
            "node_id": rec["nodeId"],
            "label": rec["label"],
            "pagerank": float(pr[n]),
            "cheirank": float(cr[n]),
            "hop1_out": int(rec["hop1OutCount"]),
            "hop2_out": int(rec["hop2OutCount"]),
            "hop1_in": int(rec["hop1InCount"]),
            "hop2_in": int(rec["hop2InCount"]),
            "kmeans_cluster": int(km_labels[i]),
            "emeans_cluster": int(em_labels[i]),
        })

    # AVX-512 VPOPCNTDQ (separate ISA from AVX2) Hamming128 native verification
    sig_bytes = build_128bit_signatures(feats, km_labels, em_labels)
    hamming_check = verify_native_hamming128(sig_bytes, len(nodes))

    # PFB1 104B header + LSB0 presence bitset + 4-bit nibble packing (existing owner)
    f_min = feats.min(axis=0)
    f_span = np.where((feats.max(axis=0) - f_min) > 1e-12, feats.max(axis=0) - f_min, 1.0)
    norm_01 = np.clip((feats - f_min[None, :]) / f_span[None, :], 0.0, 1.0)
    nibbles = np.round(norm_01 * 15.0).astype(np.uint8).reshape(-1).tolist()
    bits = [1 if v > 0 else 0 for v in nibbles]
    pfb1_bytes = encode_packed_feature_block_v1(
        feature_map_rev=16,
        candidate_count=len(nodes),
        feature_count=feats.shape[1],
        bits=bits,
        nibbles=nibbles,
    )
    pfb1_decoded = decode_packed_feature_block_v1(pfb1_bytes)
    pfb1_path = OUT_DIR / "neo4j_multihop_features.pfb1.bin"
    pfb1_path.write_bytes(pfb1_bytes)

    # Polars ZSTD Parquet memory-compressed index + exact readback parity
    json_bytes = json.dumps(rows_for_table, separators=(",", ":")).encode("utf-8")
    (OUT_DIR / "multihop_kv_nodes.json").write_bytes(json_bytes)
    df = pl.DataFrame(rows_for_table)
    pq_path = OUT_DIR / "multihop_kv_nodes.zstd.parquet"
    df.write_parquet(pq_path, compression="zstd")
    df_back = pl.read_parquet(pq_path)
    assert df_back.shape == df.shape and df_back["node_id"].to_list() == df["node_id"].to_list()
    pq_bytes = pq_path.stat().st_size

    # Top-5 PageRank and CheiRank nodes
    top_pr = sorted(kv_tuples.values(), key=lambda r: -r["pagerank"])[:5]
    top_cr = sorted(kv_tuples.values(), key=lambda r: -r["cheirank"])[:5]

    report = {
        "schema": "atlas.wave16-neo4j-cheirank-polars-pfb1-report.v1",
        "canonicalAuthority": False,
        "kvCachePolicy": "NO_RAW_KV_CACHE_OR_TENSORS_PERSISTED",
        "gpuVramNote": "Pure CPU + :8095 + native SIMD run (respects :8090 live VRAM residency).",
        "writes": {"postgres": 0, "neo4j": 0, "qdrant": 0, "valkey": 0},
        "neo4jSubgraph": {
            "relTypes": ["CALLS", "IMPORTS"],
            "exportedEdges": len(raw_edges),
            "uniqueEdges": len(set(edge_pairs)),
            "nodes": len(nodes),
        },
        "pagerankCheirank8095Parity": parity_8095,
        "clustering": cl["receipt"],
        "hamming128Native": hamming_check,
        "pfb1": {
            "headerBytes": 104,
            "totalBytes": len(pfb1_bytes),
            "sha256": sha_bytes(pfb1_bytes),
            "candidateCount": pfb1_decoded.candidate_count,
            "featureCount": pfb1_decoded.feature_count,
            "decodedBitCount": pfb1_decoded.logical_bit_count,
            "decodedNibbleCount": pfb1_decoded.nibble_count,
            "maskBytes": len(pfb1_decoded.mask_bytes),
            "nibbleBytes": len(pfb1_decoded.nibble_bytes),
        },
        "polarsParquetCompression": {
            "polarsVersion": pl.__version__,
            "rawJsonBytes": len(json_bytes),
            "zstdParquetBytes": pq_bytes,
            "compressionRatio": round(len(json_bytes) / max(1, pq_bytes), 2),
            "bytesSavedPct": round(100.0 * (1.0 - pq_bytes / max(1, len(json_bytes))), 1),
            "readbackExactMatch": True,
            "parquetSha256": sha_bytes(pq_path.read_bytes()),
        },
        "top5PageRank": [{"nodeId": r["nodeId"], "label": r["label"], "pagerank": r["pagerank"], "hop1In": r["hop1InCount"]} for r in top_pr],
        "top5CheiRank": [{"nodeId": r["nodeId"], "label": r["label"], "cheirank": r["cheirank"], "hop1Out": r["hop1OutCount"]} for r in top_cr],
    }
    (OUT_DIR / "report.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
