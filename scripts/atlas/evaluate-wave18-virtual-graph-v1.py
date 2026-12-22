"""Bounded read-only Neo4j/NetworkX bridge evaluation. Graph identities require separate admission."""
import argparse
import hashlib
import json
import runpy
import time
from pathlib import Path, PurePosixPath

import networkx as nx
from neo4j import GraphDatabase, READ_ACCESS

ROOT = Path(__file__).resolve().parents[2]
RELATIONS = ["FROM_SOURCE", "IMPORTS", "CALLS", "USED_CONCEPT", "BELONGS_TO_FEATURE", "IMPLEMENTS_FEATURE"]
SEMANTIC = {"Concept", "Feature", "AtlasFeature", "ParentAtlasFeature"}


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def relative(value):
    if not isinstance(value, str) or not value or "\\" in value or ":" in value:
        return None
    p = PurePosixPath(value)
    return value if not p.is_absolute() and ".." not in p.parts and str(p) == value else None


def metrics(graph, seeds):
    if not seeds:
        raise ValueError("EMPTY_SEED_COHORT")
    times, reached, concepts = [], [0] * 3, set()
    for seed in seeds:
        start = time.perf_counter()
        seen = {seed}
        frontier = {seed}
        for depth in range(3):
            frontier = {v for u in frontier for v in graph.neighbors(u)} - seen
            seen.update(frontier)
            semantic = {v for v in seen if graph.nodes[v]["label"] in SEMANTIC}
            reached[depth] += bool(semantic)
            concepts.update(semantic)
        times.append((time.perf_counter() - start) * 1000)
    times.sort()
    return {"seeds": len(seeds), "semanticReachLe1Le2Le3": reached,
            "uniqueSemanticNodes": len(concepts), "p50Ms": times[len(times)//2],
            "p95Ms": times[min(len(times)-1, int(len(times)*.95))]}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", required=True)
    args = parser.parse_args()
    out = (ROOT / args.output).resolve()
    if out.parent != (ROOT / ".tmp/review").resolve() or out.exists():
        raise ValueError("NEW_REVIEW_OUTPUT_REQUIRED")
    auth = runpy.run_path(str(ROOT / "scripts/atlas/audit-wave17-neo4j-multihop-bridges-v1.py"))["get_neo4j_auth"]()
    graph = nx.Graph()
    truncated = 0
    with GraphDatabase.driver("bolt://127.0.0.1:7687", auth=auth, connection_timeout=5) as driver:
        with driver.session(default_access_mode=READ_ACCESS) as session:
            overlap = session.run(
                "MATCH (f:CodebaseFile) WITH collect(DISTINCT f.path) AS ps, "
                "collect(DISTINCT f.filePath) AS fps "
                "MATCH (s:SourceRef) RETURN count(s) AS total, "
                "sum(CASE WHEN s.source_ref IN ps OR s.source_ref IN fps THEN 1 ELSE 0 END) AS matches"
            ).single()
            duplicates = session.run(
                "MATCH (f:CodebaseFile) WHERE f.dataQualityFlag = 'DUPLICATE_ABSOLUTE_PATH' "
                "RETURN count(f) AS n"
            ).single()["n"]
            seeds_raw = list(session.run("MATCH (f:CodebaseFile) RETURN elementId(f) AS id, "
                "f.path AS path, f.filePath AS filePath, f.dataQualityFlag AS flag ORDER BY elementId(f) LIMIT 500"))
            seeds = [r["id"] for r in seeds_raw]
            for r in seeds_raw:
                graph.add_node(r["id"], label="CodebaseFile")
            frontier = seeds
            expanded = set()
            for _ in range(3):
                next_ids = set()
                for start in range(0, len(frontier), 100):
                    batch = frontier[start:start+100]
                    query = """UNWIND $ids AS id MATCH (n) WHERE elementId(n)=id
                      CALL (n) { MATCH (n)-[r]-(m) WHERE type(r) IN $rels
                        RETURN elementId(m) AS target, head(labels(m)) AS label, type(r) AS rel
                        ORDER BY target, rel LIMIT 33 }
                      RETURN id AS source, target, label, rel ORDER BY source, target, rel"""
                    counts = {}
                    for r in session.run(query, ids=batch, rels=RELATIONS):
                        source = r["source"]
                        counts[source] = counts.get(source, 0) + 1
                        if counts[source] > 32:
                            truncated += 1
                            continue
                        target = r["target"]
                        graph.add_node(target, label=r["label"] or "Node")
                        graph.add_edge(source, target, relation=r["rel"])
                        if target not in expanded:
                            next_ids.add(target)
                    expanded.update(batch)
                frontier = sorted(next_ids - expanded)
                if len(graph) > 50000:
                    raise RuntimeError("GRAPH_NODE_BUDGET_EXCEEDED")
            paths = {p for r in seeds_raw for p in (relative(r["path"]), relative(r["filePath"])) if p}
            refs = {}
            for r in session.run("MATCH (s:SourceRef) WHERE s.source_ref IN $paths "
                                 "RETURN elementId(s) AS id, s.source_ref AS path, keys(s) AS keys", paths=sorted(paths)):
                refs.setdefault(r["path"], []).append(dict(r))
    candidates = []
    for seed in seeds_raw:
        if seed["flag"] or (seed["path"] and seed["filePath"] and seed["path"] != seed["filePath"]):
            continue
        path = relative(seed["path"]) or relative(seed["filePath"])
        matches = refs.get(path, [])
        if len(matches) == 1:
            candidates.append({"codebaseFileId": seed["id"], "sourceRefId": matches[0]["id"], "path": path,
                "missing": ["TRUSTED_WORKSPACE_ADMISSION", "SOURCE_REVISION", "CONTENT_CHECKSUM",
                            "GRAPH_REVISION_BINDING"], "status": "PROPOSAL_ONLY"})
    # Path-only matches cannot be added to the qualified overlay.
    overlay = graph.copy()
    report = {"schema": "atlas.wave18-virtual-graph-evaluation.v1", "status": "PARTIAL",
        "scope": "bounded live graph readback; no admitted bridge identities",
        "baseline": metrics(graph, seeds), "qualifiedOverlay": metrics(overlay, seeds),
        "pathCandidates": candidates, "qualifiedBridges": 0, "fanoutLimit": 32,
        "globalPathOverlap": dict(overlap), "duplicateAbsolutePathFlags": duplicates,
        "truncatedNodeExpansions": truncated, "nodes": len(graph), "edges": graph.number_of_edges(),
        "graphReadbackSha256": digest(sorted((min(a,b), max(a,b), d["relation"]) for a,b,d in graph.edges(data=True))),
        "canonicalAuthority": False, "writesPerformed": False}
    with out.open("x", encoding="utf-8") as f:
        json.dump(report, f, indent=2)
        f.write("\n")
    print(json.dumps({k: report[k] for k in ("status", "baseline", "qualifiedBridges", "truncatedNodeExpansions")}))


if __name__ == "__main__":
    main()
