#!/usr/bin/env python3
"""Read-only Neo4j GraphRAG DAG export + :8095 NetworkX parity + pysimdjson/AVX-512 CSR proof.

Exports a bounded Neo4j subgraph (DEPENDS_ON + CALLS + IMPORTS + USED_CONCEPT + IMPLEMENTS_FEATURE)
into:
  - graphrag-edges.ndjson (stream-verified via simdjson_graphrag_codec_v1)
  - graphrag-csr-tuples.json (tuple format [[u,v,w], ...] verified via native tensorrt_bridge.node simdJsonToCSR)
  - graphrag-edges.zstd.parquet (Polars ZSTD compressed, RTX cuDF/cuGraph ready once VRAM released)
  - graphrag-edges.arrow.ipc (PyArrow IPC, compatible with :8095 pyarrow 25.0.1)

Never writes to Neo4j/PG18/Qdrant/Valkey. Never allocates GPU VRAM while :8090 is resident.
"""
from __future__ import annotations

import hashlib
import json
import os
import subprocess
import sys
import time
from pathlib import Path
from typing import Any

import networkx as nx
import polars as pl
import pyarrow as pa
import pyarrow.ipc as pa_ipc
from neo4j import GraphDatabase

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))

from parent_atlas_ontology.simdjson_graphrag_codec_v1 import (  # noqa: E402
    active_parser_info,
    build_csr_tuple_payload,
    stream_graphrag_ndjson,
)

OUT_DIR = ROOT / ".tmp" / "atlas" / "wave16-neo4j-graphrag-export-v1"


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


def export_graphrag_edges() -> list[dict[str, Any]]:
    user, pw = get_neo4j_auth()
    drv = GraphDatabase.driver("bolt://127.0.0.1:7687", auth=(user, pw))
    out: list[dict[str, Any]] = []
    try:
        with drv.session() as s:
            queries = [
                ("DEPENDS_ON", 200),
                ("CALLS", 800),
                ("IMPORTS", 800),
                ("USED_CONCEPT", 800),
                ("IMPLEMENTS_FEATURE", 400),
            ]
            for rel, lim in queries:
                cypher = (
                    f"MATCH (a)-[r:{rel}]->(b) "
                    "RETURN elementId(r) AS edgeId, elementId(a) AS srcId, head(labels(a)) AS srcLabel, "
                    "type(r) AS relType, elementId(b) AS dstId, head(labels(b)) AS dstLabel "
                    "LIMIT $lim"
                )
                for row in s.run(cypher, lim=lim):
                    out.append({
                        "edgeId": str(row["edgeId"]),
                        "srcId": str(row["srcId"]),
                        "srcLabel": str(row["srcLabel"] or "Node"),
                        "relType": str(row["relType"]),
                        "dstId": str(row["dstId"]),
                        "dstLabel": str(row["dstLabel"] or "Node"),
                        "weight": 1.0,
                    })
    finally:
        drv.close()
    return out


def verify_8095_arrow_and_networkx(arrow_path: Path, host_nodes: int, host_edges: int, host_is_dag_dep: bool) -> dict[str, Any]:
    container_path = f"/workspace/{arrow_path.relative_to(ROOT).as_posix()}"
    code = (
        "import json, networkx as nx, pyarrow.ipc as pa_ipc\n"
        f"with open({json.dumps(container_path)}, 'rb') as f:\n"
        "    tbl = pa_ipc.open_file(f).read_all()\n"
        "srcs = tbl['srcId'].to_pylist()\n"
        "dsts = tbl['dstId'].to_pylist()\n"
        "rels = tbl['relType'].to_pylist()\n"
        "G = nx.DiGraph(zip(srcs, dsts))\n"
        "Gdep = nx.DiGraph((s, d) for s, d, r in zip(srcs, dsts, rels) if r == 'DEPENDS_ON')\n"
        "pr = nx.pagerank(G, alpha=0.85, max_iter=100, tol=1e-10)\n"
        "print(json.dumps({'nodes': G.number_of_nodes(), 'edges': G.number_of_edges(), "
        "'depNodes': Gdep.number_of_nodes(), 'depEdges': Gdep.number_of_edges(), "
        "'depIsDag': nx.is_directed_acyclic_graph(Gdep), 'prSum': round(sum(pr.values()), 10)}))\n"
    )
    proc = subprocess.run(
        ["docker", "exec", "miniforge-nlp-sidecar", "python", "-c", code],
        capture_output=True,
        text=True,
        timeout=30,
        check=True,
    )
    remote = json.loads(proc.stdout.strip())
    return {
        "runtime": "miniforge-nlp-sidecar :8095 (pyarrow 25.0.1 + networkx 3.6.1)",
        **remote,
        "parityOk": remote["nodes"] == host_nodes and remote["edges"] == host_edges and remote["depIsDag"] == host_is_dag_dep,
    }


def verify_node_avx512_simdjson_csr(csr_path: Path) -> dict[str, Any]:
    js = (
        "const fs = require('node:fs');"
        "const trt = require('./simd-bridge/cpp/build-x64-fallback/Release/tensorrt_bridge.node');"
        "const raw = fs.readFileSync(" + json.dumps(str(csr_path)) + ");"
        "const backend = trt.simdJsonBackend();"
        "const t0 = performance.now();"
        "const valid = trt.simdJsonValidate(raw);"
        "const parseMs = performance.now() - t0;"
        "const t1 = performance.now();"
        "const csr = trt.simdJsonToCSR(raw);"
        "const csrMs = performance.now() - t1;"
        "console.log(JSON.stringify({"
        "  simdjsonBackend: backend,"
        "  simdjsonValid: Boolean(valid),"
        "  validateMs: Number(parseMs.toFixed(3)),"
        "  csrMs: Number(csrMs.toFixed(3)),"
        "  csrNumNodes: csr.numNodes,"
        "  csrNumEdges: csr.numEdges,"
        "  rowPtrLen: csr.rowPtr ? csr.rowPtr.length : 0,"
        "  colIndicesLen: csr.colIndices ? csr.colIndices.length : 0"
        "}));"
    )
    proc = subprocess.run(["node", "-e", js], cwd=str(ROOT), capture_output=True, text=True, check=True)
    return json.loads(proc.stdout.strip())


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    raw_edges = export_graphrag_edges()

    ndjson_path = OUT_DIR / "graphrag-edges.ndjson"
    ndjson_bytes = ("\n".join(json.dumps(e, separators=(",", ":")) for e in raw_edges) + "\n").encode("utf-8")
    ndjson_path.write_bytes(ndjson_bytes)

    # Stream & benchmark with host pysimdjson_graphrag_codec_v1
    t0 = time.perf_counter()
    streamed = list(stream_graphrag_ndjson(ndjson_path))
    stream_ms = (time.perf_counter() - t0) * 1000.0

    # Host NetworkX DAG + stats
    G = nx.DiGraph((e["srcId"], e["dstId"]) for e in streamed)
    G_dep = nx.DiGraph((e["srcId"], e["dstId"]) for e in streamed if e["relType"] == "DEPENDS_ON")
    host_dep_is_dag = nx.is_directed_acyclic_graph(G_dep)

    # CSR tuple payload [[u, v, w], ...] for native tensorrt_bridge.node simdJsonToCSR
    csr_payload = build_csr_tuple_payload(streamed)
    csr_path = OUT_DIR / "graphrag-csr-tuples.json"
    csr_bytes = json.dumps(csr_payload, separators=(",", ":")).encode("utf-8")
    csr_path.write_bytes(csr_bytes)
    native_simd = verify_node_avx512_simdjson_csr(csr_path)

    # Polars ZSTD Parquet (RTX cuDF/cuGraph ready once VRAM released)
    df = pl.DataFrame(streamed)
    pq_path = OUT_DIR / "graphrag-edges.zstd.parquet"
    df.write_parquet(pq_path, compression="zstd")
    pq_bytes = pq_path.stat().st_size

    # PyArrow IPC for :8095 sidecar readback
    arrow_path = OUT_DIR / "graphrag-edges.arrow.ipc"
    tbl = df.to_arrow()
    with pa_ipc.new_file(arrow_path, tbl.schema) as writer:
        writer.write_table(tbl)
    sidecar_8095 = verify_8095_arrow_and_networkx(arrow_path, G.number_of_nodes(), G.number_of_edges(), host_dep_is_dag)

    # Relation breakdown
    rel_counts: dict[str, int] = {}
    for e in streamed:
        rel_counts[e["relType"]] = rel_counts.get(e["relType"], 0) + 1

    report = {
        "schema": "atlas.wave16-neo4j-graphrag-export.v1",
        "canonicalAuthority": False,
        "writes": {"neo4j": 0, "postgres": 0, "qdrant": 0, "valkey": 0},
        "rtxStatus": "GATED_LOW_FREE_VRAM_356_MIB_CPU_ARROW_PARQUET_STAGED",
        "exportedEdges": len(streamed),
        "uniqueGraphNodes": G.number_of_nodes(),
        "uniqueGraphEdges": G.number_of_edges(),
        "relCounts": dict(sorted(rel_counts.items())),
        "dependsOnDagCheck": {"nodes": G_dep.number_of_nodes(), "edges": G_dep.number_of_edges(), "isDag": host_dep_is_dag},
        "pythonSimdjsonCodec": {
            **active_parser_info(),
            "streamValidatedMs": round(stream_ms, 3),
            "ndjsonBytes": len(ndjson_bytes),
            "ndjsonSha256": sha_bytes(ndjson_bytes),
        },
        "nativeTensorrtBridgeSimdjson": native_simd,
        "sidecar8095ArrowNetworkxParity": sidecar_8095,
        "compression": {
            "ndjsonBytes": len(ndjson_bytes),
            "arrowIpcBytes": arrow_path.stat().st_size,
            "zstdParquetBytes": pq_bytes,
            "parquetCompressionRatio": round(len(ndjson_bytes) / max(1, pq_bytes), 2),
            "parquetSha256": sha_bytes(pq_path.read_bytes()),
        },
    }
    (OUT_DIR / "report.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
