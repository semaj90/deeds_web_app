"""Read-only sparse spectral diagnostic on a checksum-verified graph artifact."""
import argparse
import hashlib
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))
from atlas_graph_runtime.dependency_lookup_cli_v1 import _load_verified_snapshot
from atlas_compute.spectral_reference import hypergraph_spectral_sparse_v1
from scipy import sparse
import numpy as np


def evaluate(artifact):
    manifest, nodes, edges, _ = _load_verified_snapshot(artifact)
    pairs = [(v, j) for j, edge in enumerate(edges)
             for v in (edge["src_gpu_node_id"], edge["dst_gpu_node_id"])]
    active = sorted({v for v, _ in pairs})
    index = {v: i for i, v in enumerate(active)}
    h = sparse.csr_matrix((np.ones(len(pairs)), ([index[v] for v, _ in pairs], [j for _, j in pairs])),
                          shape=(len(active), len(edges)))
    result = hypergraph_spectral_sparse_v1(h, np.ones(len(edges)), dimensions=4)
    coordinates = np.asarray(result["vectors"], dtype="<f8")
    return {
        "schema": "atlas.structural-hypergraph-spectral-diagnostic.v1",
        "graphRevision": manifest["graphRevision"], "workspaceRevision": manifest["workspaceRevision"],
        "nodeTableHash": manifest["nodeTableHash"], "edgeTableHash": manifest["edgeTableHash"],
        "activeGraphOrdinals": active, "isolatedGraphOrdinals": sorted(set(range(len(nodes))) - set(active)),
        "edgeCount": len(edges), "arity": 2, "components": result["components"],
        "eigenvalues": result["eigenvalues"].tolist(), "boundaryGap": result["boundaryGap"],
        "residualFrobenius": result["residualFrobenius"], "orthogonalityError": result["orthogonalityError"],
        "coordinateSha256": hashlib.sha256(coordinates.tobytes()).hexdigest(),
        "basisStableAtBoundary": result["boundaryGap"] is not None and result["boundaryGap"] > 1e-8,
        "candidateOrdinalBinding": False, "productionAdmission": False, "writesPerformed": False,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--artifact-dir", required=True)
    parser.add_argument("--output", required=True)
    args = parser.parse_args()
    output = (ROOT / args.output).resolve()
    if output.parent != (ROOT / ".tmp/review").resolve():
        raise ValueError("SCRATCH_OUTPUT_REQUIRED")
    report = evaluate((ROOT / args.artifact_dir).resolve())
    payload = (json.dumps(report, sort_keys=True, separators=(",", ":"), allow_nan=False) + "\n").encode()
    with output.open("xb") as stream:
        stream.write(payload)
    print(json.dumps({"sha256": hashlib.sha256(payload).hexdigest(),
                      "active": len(report["activeGraphOrdinals"]), "basisStable": report["basisStableAtBoundary"]}))
