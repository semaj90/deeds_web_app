#!/usr/bin/env python3
"""Diagnostic PPR on the verified structural graph, using graph ordinals only."""
import argparse
from dataclasses import asdict
import hashlib
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))
from atlas_graph_runtime.dependency_lookup_cli_v1 import _load_verified_snapshot
from atlas_graph_runtime.networkx_executor import run_personalized_pagerank
from atlas_graph_runtime.ppr_parity import build_ppr_execution_identity_v1


def prove(artifact_dir: Path) -> dict:
    manifest, nodes, edges, _ = _load_verified_snapshot(artifact_dir)
    # This execution uses graph ordinals, with the graph ordinal map as its
    # diagnostic candidate map. It cannot qualify a retrieval candidate map.
    ordinals = [int(row["gpu_node_id"]) for row in nodes]
    packet_nodes = sorted(
        (row for row in nodes if row.get("packet_key") and
         row["graph_node_key"] == "packet:" + row["packet_key"]),
        key=lambda row: row["gpu_node_id"],
    )
    if not packet_nodes:
        raise ValueError("PPR_PACKET_SEED_UNAVAILABLE")
    seed = int(packet_nodes[0]["gpu_node_id"])
    pairs = sorted(set((e["src_gpu_node_id"], e["dst_gpu_node_id"]) for e in edges))
    graph_map = manifest["graphOrdinalMapChecksum"].removeprefix("sha256:")
    # Diagnostic candidate rows are the graph nodes, not retrieval chunks.
    candidate_map = hashlib.sha256(json.dumps(
        {"kind": "diagnostic-graph-nodes", "graphMap": graph_map, "ordinals": ordinals},
        sort_keys=True, separators=(",", ":"),
    ).encode()).hexdigest()
    identity = build_ppr_execution_identity_v1(
        graph_revision=manifest["graphRevision"],
        candidate_snapshot_revision="diagnostic-graph:" + manifest["graphRevision"],
        candidate_ordinal_map_checksum="sha256:" + candidate_map,
        graph_ordinal_map_checksum="sha256:" + graph_map,
        candidate_ordinals=ordinals, edge_ordinals=pairs, seed_weights={seed: 1.0},
    )
    scores, receipt = run_personalized_pagerank(identity=identity)
    if set(scores) != set(ordinals) or abs(sum(scores.values()) - 1.0) > 1e-7:
        raise ValueError("PPR_SCORE_MASS_OR_ORDINAL_MISMATCH")
    return {
        "schema": "atlas.current-structural-ppr-cpu-proof.v1",
        "status": "DIAGNOSTIC_GRAPH_ORDINALS_ONLY",
        "workspaceRevision": manifest["workspaceRevision"],
        "graphRevision": manifest["graphRevision"],
        "projectionRevision": manifest["projectionRevision"],
        "graphOrdinalMapChecksum": manifest["graphOrdinalMapChecksum"],
        "nodeTableHash": manifest["nodeTableHash"],
        "edgeTableHash": manifest["edgeTableHash"],
        "seedGraphOrdinal": seed,
        "inputChecksum": identity.canonical_input_checksum(),
        "receipt": asdict(receipt),
        "scores": [{"graphOrdinal": n, "nodeKey": nodes[n]["graph_node_key"],
                    "packetKey": nodes[n].get("packet_key"), "score": scores[n]}
                   for n in sorted(scores)],
        "retrievalAdmission": False, "canonicalAuthority": False, "writesPerformed": False,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--artifact-dir", required=True)
    parser.add_argument("--output", required=True)
    args = parser.parse_args()
    output = (ROOT / args.output).resolve()
    if output.parent != (ROOT / ".tmp" / "review").resolve():
        raise ValueError("SCRATCH_OUTPUT_REQUIRED")
    report = prove((ROOT / args.artifact_dir).resolve())
    payload = (json.dumps(report, sort_keys=True, separators=(",", ":")) + "\n").encode()
    with output.open("xb") as stream:
        stream.write(payload)
    print(json.dumps({"status": report["status"], "nodes": len(report["scores"]),
                      "sha256": hashlib.sha256(payload).hexdigest()}))
