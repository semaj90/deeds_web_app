"""CPU-only: rotation/codec invariants and August snapshot connectivity. No DB, no GPU, no writes except the receipt."""
import json, os, sys
import numpy as np, pyarrow.parquet as pq
from scipy.sparse import csr_matrix
from scipy.sparse.csgraph import connected_components
sys.path.insert(0, os.getcwd())
from atlas_graph_runtime import hypersphere_isoquant4_helpers_v1 as h

out = sys.argv[1]
rep = {"schema": "atlas.eg2-cpu-invariants-check.v1", "device": "cpu", "canonicalAuthority": False, "databaseWrites": False}
rng = np.random.default_rng(20261231)
x = h.project_hypersphere_batch_v1(rng.normal(size=(2000, 768)))

# SO(4) exactly as the experiment builds it (taken from the preserved script)
src = open(sys.argv[2], encoding="utf-8").read()
ns = {"np": np}
exec(src[src.index("def so4_blocks"):src.index("R = so4_blocks")], ns)
R = ns["so4_blocks"](192, 20261231)
rots = {"so4_blocks": lambda v: np.einsum("nbj,bij->nbi", v.reshape(len(v), 192, 4), R).reshape(len(v), 768),
        "hadamard64": lambda v: h.apply_isoquant_rotation_batch_v1(v, variant="isoquant_fast"),
        "haar768": lambda v: h.apply_isoquant_rotation_batch_v1(v, variant="isoquant_full")}
rep["so4MaxOrthogonalityError"] = float(np.abs(R @ R.transpose(0, 2, 1) - np.eye(4)).max())
rep["so4Determinants"] = [float(np.linalg.det(R.astype(np.float64)).min()), float(np.linalg.det(R.astype(np.float64)).max())]
for name, f in rots.items():
    y = f(x)
    rep[name] = {"maxNormError": float(np.abs(np.linalg.norm(y, axis=1) - 1).max()),
                 "maxDotProductError": float(np.abs(y[:200] @ y[200:400].T - x[:200] @ x[200:400].T).max())}
codes, scales = h.quantize_isoquant4_batch_v1(x)
q = np.clip(np.rint(x / scales[:, None]), -7, 7)
dec = h.dequantize_isoquant4_batch_v1(codes, scales, 768)
rep["nibble"] = {"lowNibbleIsEvenIndex": bool(((codes & 15).astype(int) - 8 == q[:, 0::2]).all()
                                              and ((codes >> 4).astype(int) - 8 == q[:, 1::2]).all()),
                 "maxDecodeErrorInSteps": float((np.abs(dec - x) / scales[:, None]).max()),
                 "bytesPerRow": int(codes.shape[1] + scales.itemsize)}

art = sys.argv[3]
nodes, edges = pq.read_table(art + "/nodes.parquet"), pq.read_table(art + "/edges.parquet")
rep["graphColumns"] = {"nodes": nodes.column_names, "edges": edges.column_names}
src_v, dst_v = edges["src_gpu_node_id"].to_numpy(), edges["dst_gpu_node_id"].to_numpy()
n = nodes.num_rows
assert src_v.min() >= 0 and max(src_v.max(), dst_v.max()) < n, "EDGE_IDS_NOT_DENSE"
a = csr_matrix((np.ones(len(src_v), np.int8), (src_v, dst_v)), shape=(n, n))
ncomp, lab = connected_components(a, directed=True, connection="weak")
size = np.bincount(lab)
outd, ind = np.bincount(src_v, minlength=n), np.bincount(dst_v, minlength=n)
rep["augustGraph"] = {"nodes": n, "edges": int(len(src_v)), "weakComponents": int(ncomp),
    "largestComponent": int(size.max()), "isolatedNodes": int(((outd + ind) == 0).sum()),
    "componentSizeCounts": {str(k): int(v) for k, v in zip(*np.unique(size, return_counts=True))} if len(np.unique(size)) < 30 else None,
    "inDegreeCounts": {str(k): int(v) for k, v in zip(*np.unique(np.minimum(ind, 5), return_counts=True))},
    "outDegreeMax": int(outd.max()), "inDegreeMax": int(ind.max())}
ref = [json.loads(l) for l in open(art + "/networkx-scores.ndjson", encoding="utf-8")]
key = next(k for k in ("pagerankRaw",) if k in ref[0])
vals = np.array([r[key] for r in ref])
rep["augustGraph"]["referencePagerank"] = {"rows": len(vals), "distinctScoresRounded1e12": int(len(np.unique(np.round(vals, 12)))),
    "rowsAtMaxScore": int((vals >= vals.max() - 1e-12).sum())}
from collections import Counter
rep["augustGraph"]["edgeTypes"] = dict(Counter(edges["edge_type"].to_pylist()))
rep["augustGraph"]["nodeKinds"] = dict(Counter(nodes["node_kind"].to_pylist()))
rep["augustGraph"]["nodesWithoutSourceRevision"] = nodes["source_revision"].null_count
json.dump(rep, open(out, "x"), indent=2)
print(json.dumps(rep, indent=1))
