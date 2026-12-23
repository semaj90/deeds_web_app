"""Compare bounded static-import PPR and rank fusion on identical query seeds."""
import hashlib
import json
import os
import sys
from pathlib import Path

os.environ["CUDA_VISIBLE_DEVICES"] = ""
sys.path.insert(0, str(Path("python").resolve()))
sys.path.insert(0, str(Path.cwd().resolve()))
import networkx as nx
from atlas_graph_runtime.tree_node_ppr_hmm_multihead_ranker_v1 import personalized_pagerank_topk_v1


def sha(data):
    return hashlib.sha256(data).hexdigest()


root = Path.cwd().resolve()
raw = Path(".tmp/review/wave48-query-import-graph-v3.json").read_bytes()
g = json.loads(raw)
query_raw = Path(".tmp/review/wave48-top10-pinned-v5.json").read_bytes()
if sha(query_raw) != g["inputSha256"]:
    raise ValueError("QUERY_RECEIPT_DRIFT")
nodes = {n["path"]: n["revision"] for n in g["nodes"]}
if len(nodes) != len(g["nodes"]) or not 0 < len(nodes) <= 128 or len(g["edges"]) > 1024:
    raise ValueError("GRAPH_BUDGET")
for path, revision in nodes.items():
    file = (root / path).resolve()
    if not file.is_relative_to(root) or "sha256:" + sha(file.read_bytes()) != revision:
        raise ValueError("SOURCE_DRIFT")
edges = []
for e in g["edges"]:
    if nodes.get(e["from"]) != e["sourceRevision"] or nodes.get(e["to"]) != e["targetRevision"]:
        raise ValueError("EDGE_REVISION")
    data = (root / e["from"]).read_bytes()
    if not 0 <= e["byteStart"] < e["byteEnd"] <= len(data) or sha(data[e["byteStart"]:e["byteEnd"]]) != e["spanSha256"]:
        raise ValueError("EDGE_SPAN")
    edges.append((e["from"], e["to"]))
seeds = g["seeds"]
if not seeds or any(s["path"] not in nodes for s in seeds):
    raise ValueError("SEED_BINDING")
weights = {s["path"]: 1 / s["lexicalRank"] for s in seeds if s["lexicalRank"] and s["lexicalRank"] > 0}
if not weights:
    raise ValueError("NO_LEXICAL_PERSONALIZATION")
total = sum(weights.values())
weights = {k: v / total for k, v in weights.items()}
results = {}
for direction, pairs in (("forward", edges), ("reverse", [(b, a) for a, b in edges])):
    graph = nx.DiGraph()
    graph.add_nodes_from(nodes)
    graph.add_edges_from(pairs)
    scores = personalized_pagerank_topk_v1(sorted(nodes), list(graph.edges), weights,
                                           iters=200, top_k=len(nodes))
    oracle = nx.pagerank(graph, alpha=.85, personalization={n: weights.get(n, 0) for n in nodes},
                         tol=1e-13, max_iter=1000)
    error = max(abs(s["pprScore"] - oracle[s["nodeId"]]) for s in scores)
    if error > 1e-8:
        raise ValueError("PPR_PARITY")
    results[direction] = {"scores": scores, "networkxMaxAbsError": error}
seed_paths = {s["path"] for s in seeds}
def ranks(values):
    return {p: 1 + sum(v > value for v in values.values()) for p, value in values.items()}
lexical = {s["path"]: s["lexicalRank"] for s in seeds if s["lexicalRank"] is not None}
lexical = {p: 1 + sum(v < value for v in lexical.values()) for p, value in lexical.items()}
semantic = ranks({s["path"]: s["eg2MaxCosine"] for s in seeds if s["eg2MaxCosine"] is not None})
lanes = {"lexical": lexical, "eg2": semantic}
for direction in results:
    scores = {s["nodeId"]: s["pprScore"] for s in results[direction]["scores"]}
    lanes[direction + "Ppr"] = ranks({p: scores[p] for p in seed_paths if scores[p] > 0})
def fuse(selected):
    return sorted(((p, sum(1 / (60 + lanes[lane][p]) for lane in selected if p in lanes[lane]))
                   for p in seed_paths), key=lambda p: (-p[1], p[0]))
comparisons = {
    "lexical": fuse(["lexical"]), "eg2": fuse(["eg2"]),
    "rrf": fuse(["lexical", "eg2"]),
    "rrfForwardPpr": fuse(["lexical", "eg2", "forwardPpr"]),
    "rrfReversePpr": fuse(["lexical", "eg2", "reversePpr"]),
}
report = {"schema": "atlas.wave48.query-graph-comparison.v1", "inputSha256": sha(raw),
          "querySha256": g["querySha256"], "nodes": len(nodes), "edges": len(edges),
          "seedCount": len(seeds), "lanes": lanes, "directions": results,
          "rankings": comparisons, "personalization": "inverse lexical rank on nominated seeds",
          "relevanceMetrics": None, "graphAdmission": False, "productionAdmission": False,
          "trainingEligible": False, "qualification": "STATIC_IMPORT_DIAGNOSTIC_ONLY"}
with Path(".tmp/review/wave48-query-graph-comparison-v4.json").open("x", encoding="utf8") as f:
    json.dump(report, f, indent=2, allow_nan=False)
print(json.dumps({"nodes": len(nodes), "edges": len(edges), "seeds": len(seeds),
                  "errors": {k: v["networkxMaxAbsError"] for k, v in results.items()}}))
