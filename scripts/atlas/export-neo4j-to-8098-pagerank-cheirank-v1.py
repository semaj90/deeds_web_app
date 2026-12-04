#!/usr/bin/env python3
"""
Read-only Neo4j Community -> :8098 (cugraph.pagerank) PageRank + CheiRank Bridge (v1).

Exports a bounded directed subgraph from Neo4j Community (:7474), writes:
  - forward/  (G: src -> dst)   for PageRank
  - reversed/ (G^T: dst -> src) for CheiRank
loads each into :8098 /v1/graph/load, runs /v1/graph/pagerank, and verifies parity
against NetworkX DiGraph PageRank/CheiRank.
"""
from __future__ import annotations

import base64
import hashlib
import json
import os
import urllib.error
import urllib.request
import sys
from pathlib import Path
from typing import Any

import networkx as nx
import pandas as pd

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))
from atlas_graph_runtime.graph_projection_manifest import graph_ordinal_map_checksum_v1  # noqa: E402
from atlas_rapids_graph_runtime import hash_graph_snapshot_parity_rows_v1  # noqa: E402
OUT_DIR = ROOT / "sveltekit-frontend" / "docs" / "reports" / "neo4j-8098-export-v1"
REPORT_PATH = ROOT / ".tmp" / "atlas" / "neo4j-8098-pagerank-cheirank-v1.json"
SIDECAR_8098 = os.getenv("ATLAS_GPU_8098_URL", "http://127.0.0.1:8098").rstrip("/")
NEO4J_HTTP = os.getenv("NEO4J_HTTP_URL", "http://127.0.0.1:7474").rstrip("/")


def digest(obj: Any) -> str:
    encoded = json.dumps(obj, separators=(",", ":"), sort_keys=True).encode("utf-8")
    return "sha256:" + hashlib.sha256(encoded).hexdigest()


def load_neo4j_password() -> str:
    for env_path in (ROOT / ".env", ROOT / "sveltekit-frontend" / ".env"):
        if env_path.exists():
            for line in env_path.read_text(encoding="utf-8").splitlines():
                if line.startswith("NEO4J_PASSWORD="):
                    return line.split("=", 1)[1].strip()
    return os.getenv("NEO4J_PASSWORD", "password")


def neo4j_query(cypher: str) -> list[list[Any]]:
    pw = load_neo4j_password()
    auth = base64.b64encode(f"neo4j:{pw}".encode("utf-8")).decode("ascii")
    req = urllib.request.Request(
        f"{NEO4J_HTTP}/db/neo4j/tx/commit",
        data=json.dumps({"statements": [{"statement": cypher}]}).encode("utf-8"),
        headers={"content-type": "application/json", "authorization": f"Basic {auth}"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=15) as resp:
        payload = json.loads(resp.read().decode("utf-8"))
    if payload.get("errors"):
        raise RuntimeError(f"NEO4J_QUERY_ERROR:{payload['errors']}")
    return [row["row"] for row in payload["results"][0]["data"]]


def post_8098(endpoint: str, body: dict[str, Any]) -> dict[str, Any]:
    req = urllib.request.Request(
        f"{SIDECAR_8098}{endpoint}",
        data=json.dumps(body).encode("utf-8"),
        headers={"content-type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        body_text = exc.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"HTTP_{exc.code}_{endpoint}:{body_text}") from exc


def to_wsl_path(win_or_posix: Path) -> str:
    s = win_or_posix.resolve().as_posix()
    if len(s) >= 2 and s[1] == ":":
        return f"/mnt/{s[0].lower()}{s[2:]}"
    return s


def run_mode(
    mode_name: str,
    nodes: list[dict[str, Any]],
    edges: list[tuple[int, int, float]],
    key_by_id: dict[int, str],
) -> dict[str, Any]:
    artifact_dir = OUT_DIR / mode_name
    artifact_dir.mkdir(parents=True, exist_ok=True)
    pd.DataFrame(nodes).to_parquet(artifact_dir / "nodes.parquet", index=False)
    pd.DataFrame(edges, columns=["src_gpu_node_id", "dst_gpu_node_id", "weight"]).to_parquet(
        artifact_dir / "edges.parquet", index=False
    )

    node_rows = pd.DataFrame(nodes).sort_values("gpu_node_id").to_dict(orient="records")
    edge_rows = (
        pd.DataFrame(edges, columns=["src_gpu_node_id", "dst_gpu_node_id", "weight"])
        .sort_values(["src_gpu_node_id", "dst_gpu_node_id"], kind="stable")
        .to_dict(orient="records")
    )
    node_hash = hash_graph_snapshot_parity_rows_v1(node_rows)
    edge_hash = hash_graph_snapshot_parity_rows_v1(edge_rows)
    workspace_rev = digest({"source": "neo4j-community-5.26.30", "mode": mode_name})
    graph_rev = digest({"mode": mode_name, "nodeHash": node_hash, "edgeHash": edge_hash})
    ordinal_rows = [
        {"graphOrdinal": int(n["gpu_node_id"]), "graphNodeKey": str(n["graph_node_key"])}
        for n in node_rows
    ]
    ordinal_map_checksum = graph_ordinal_map_checksum_v1(graph_rev, workspace_rev, ordinal_rows)
    proj_rev = digest({"mode": mode_name, "producer": "neo4j-8098-bridge-v1", "directed": True})
    proj_checksum = digest({"graphRev": graph_rev, "projRev": proj_rev, "ordinalMapChecksum": ordinal_map_checksum})

    manifest = {
        "workspaceRevision": workspace_rev,
        "graphRevision": graph_rev,
        "projectionRevision": proj_rev,
        "producerRevision": "export-neo4j-to-8098-pagerank-cheirank-v1",
        "graphKind": "DIRECTED_CODE_SUBGRAPH",
        "directed": True,
        "symmetrizationPolicy": "NONE_DIRECTED",
        "nodeCount": len(nodes),
        "edgeCount": len(edges),
        "nodeTableHash": node_hash,
        "edgeTableHash": edge_hash,
        "ordinalMapChecksum": ordinal_map_checksum,
        "graphOrdinalMapChecksum": ordinal_map_checksum,
        "projectionChecksum": proj_checksum,
    }
    (artifact_dir / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")

    load_res = post_8098(
        "/v1/graph/load",
        {
            "artifactDir": to_wsl_path(artifact_dir),
            "expectedWorkspaceRevision": workspace_rev,
            "expectedGraphRevision": graph_rev,
            "expectedProjectionRevision": proj_rev,
            "expectedProjectionChecksum": proj_checksum,
            "expectedGraphOrdinalMapChecksum": ordinal_map_checksum,
            "replaceResident": True,
        },
    )
    pr_res = post_8098(
        "/v1/graph/pagerank",
        {
            "graphRevision": graph_rev,
            "projectionRevision": proj_rev,
            "projectionChecksum": proj_checksum,
            "expectedGraphOrdinalMapChecksum": ordinal_map_checksum,
            "topK": min(len(nodes), 512),
            "alpha": 0.85,
            "tol": 1e-6,
            "maxIter": 100,
        },
    )
    gpu_rows = pr_res.get("results", pr_res.get("rows", []))
    gpu_scores = {str(r["nodeKey"]): float(r.get("score", r.get("pagerank", 0.0))) for r in gpu_rows}

    g = nx.DiGraph()
    g.add_nodes_from(range(len(nodes)))
    g.add_weighted_edges_from(edges)
    cpu_scores_raw = nx.pagerank(g, alpha=0.85, tol=1e-6, max_iter=100, weight="weight")
    cpu_scores = {key_by_id[idx]: float(score) for idx, score in cpu_scores_raw.items()}
    common_keys = [k for k in gpu_scores if k in cpu_scores]
    max_abs_err = max((abs(gpu_scores[k] - cpu_scores[k]) for k in common_keys), default=0.0)

    top10 = sorted(gpu_scores.items(), key=lambda kv: (-kv[1], kv[0]))[:10]
    return {
        "mode": mode_name,
        "loaded": bool(load_res.get("loaded", True)),
        "backend": pr_res.get("backend"),
        "nodeCount": len(nodes),
        "edgeCount": len(edges),
        "cpuGpuMaxAbsError": round(max_abs_err, 9),
        "top10": [{"nodeKey": k, "score": round(v, 8)} for k, v in top10],
    }


def main() -> int:
    rows = neo4j_query(
        """
        MATCH (a)-[r:IMPORTS|CALLS|DEPENDS_ON|USES_TOOL|USES_ENDPOINT|IMPLEMENTS_FEATURE]->(b)
        WITH a, r, b LIMIT 250
        RETURN
          elementId(a) AS srcId,
          coalesce(a.sourceRef, a.path, a.name, labels(a)[0] + ':' + elementId(a)) AS srcLabel,
          elementId(b) AS dstId,
          coalesce(b.sourceRef, b.path, b.name, labels(b)[0] + ':' + elementId(b)) AS dstLabel,
          type(r) AS relType
        """
    )
    if not rows:
        raise SystemExit("NO_NEO4J_EDGES_FOUND")

    node_key_map: dict[str, int] = {}
    nodes: list[dict[str, Any]] = []
    key_by_id: dict[int, str] = {}

    def intern(elem_id: str, label: str) -> int:
        key = f"{label}::{elem_id.split(':')[-1]}"
        if key not in node_key_map:
            idx = len(nodes)
            node_key_map[key] = idx
            nodes.append({"gpu_node_id": idx, "graph_node_key": key, "packet_key": key})
            key_by_id[idx] = key
        return node_key_map[key]

    forward_edges: list[tuple[int, int, float]] = []
    reversed_edges: list[tuple[int, int, float]] = []
    for src_id, src_label, dst_id, dst_label, _rel in rows:
        u = intern(str(src_id), str(src_label))
        v = intern(str(dst_id), str(dst_label))
        forward_edges.append((u, v, 1.0))
        reversed_edges.append((v, u, 1.0))

    pagerank_res = run_mode("forward_pagerank", nodes, forward_edges, key_by_id)
    cheirank_res = run_mode("reversed_cheirank", nodes, reversed_edges, key_by_id)

    report = {
        "schema": "atlas.neo4j-8098-pagerank-cheirank.v1",
        "canonicalAuthority": False,
        "writesPerformed": False,
        "authority": "PROPOSAL_ONLY",
        "neo4jHttp": NEO4J_HTTP,
        "gpuSidecar8098": SIDECAR_8098,
        "pagerank": pagerank_res,
        "cheirank": cheirank_res,
    }
    REPORT_PATH.parent.mkdir(parents=True, exist_ok=True)
    REPORT_PATH.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
