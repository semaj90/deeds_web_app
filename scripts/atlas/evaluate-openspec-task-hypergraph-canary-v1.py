"""Diagnostic role-preserving task/domain incidence on the shared retrieval canary."""
import hashlib
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))
from atlas_compute.nary_networkx_alignment_v1 import build_snapshot, build_role_incidence_csr_v1, rank_snapshot_hypergraph_ppr_v1
from atlas_compute.spectral_reference import hypergraph_spectral_sparse_v1, hypergraph_role_personalized_pagerank_sparse_v1
from atlas_compute.observed_hypergraph_ppr_v1 import bounded_observed_paths_v1
from scipy import sparse


def sha(data):
    return hashlib.sha256(data).hexdigest()


def spectral_diagnostic(h, weights, *, query_scoped):
    try:
        spectral = hypergraph_spectral_sparse_v1(h, weights, dimensions=4, isolated_policy="exclude")
        return {"status": "AVAILABLE", "eigenvalues": spectral["eigenvalues"].tolist(),
                "boundaryGap": spectral["boundaryGap"], "boundaryStatus": spectral["boundaryStatus"],
                "boundaryTolerance": spectral["boundaryTolerance"],
                "basisStableAtBoundary": spectral["boundaryStatus"] == "SEPARATED_BOUNDARY",
                "residualFrobenius": spectral["residualFrobenius"],
                "components": spectral["components"], "isolatedCount": spectral["isolatedCount"],
                "isolatedPolicy": spectral["isolatedPolicy"]}
    except ValueError as error:
        if not query_scoped or str(error) not in {"HYPERGRAPH_SPECTRAL_INSUFFICIENT_NONZERO_MODES",
                                                  "HYPERGRAPH_SPECTRAL_BUDGET_INVALID"}:
            raise
        return {"status": "UNAVAILABLE", "reason": str(error), "eigenvalues": None,
                "boundaryGap": None, "boundaryStatus": "BOUNDARY_UNAVAILABLE", "basisStableAtBoundary": False,
                "residualFrobenius": None, "components": None}


def traversal_bounds(snapshot, seeds, task_nodes, transitions):
    """Measure deterministic, role-constrained expansion at each diagnostic budget."""
    cases = []
    for hops in (0, 1, 2):
        for fanout in (8, 16, 32):
            paths, limited = bounded_observed_paths_v1(
                snapshot, seeds, max_hops=hops, max_paths=512, max_fanout=fanout,
                allowed_role_transitions=transitions)
            targets = {p["target"] for p in paths} & task_nodes
            cases.append({"hops": hops, "fanout": fanout, "pathCap": 512,
                          "paths": len(paths), "taskTargets": len(targets), "capped": limited})
    return cases


def main():
    folder = ROOT / ".tmp/review/openspec-task-clusters-v2"
    def read(name):
        raw = (folder / name).read_bytes()
        return raw, json.loads(raw)

    bm_raw, bm = read("bm25-canary-v2.json")
    eg_raw, eg = read("eg2-canary-v2.json")
    tax_raw = (folder / "taxonomy-bindings.ndjson").read_bytes()
    _, audit = read("taxonomy-audit.json")
    if sha(tax_raw) != audit["outputSha256"] or eg["bm25ArtifactSha256"] != sha(bm_raw):
        raise ValueError("INPUT_CHECKSUM_MISMATCH")
    rows = [json.loads(line) for line in tax_raw.splitlines() if line]
    by_id = {r["taskId"]: r for r in rows}
    if len(by_id) != len(rows):
        raise ValueError("DUPLICATE_TASK")
    revision = "diagnostic:" + sha(bm_raw + tax_raw)
    facts = []
    excluded = []
    stdin_mode = "--query-seeds-stdin" in sys.argv[1:]
    request = json.load(sys.stdin) if stdin_mode else None
    if stdin_mode:
        ids = request.get("taskIds")
        if (not isinstance(request.get("query"), str) or not request["query"].strip()
                or not isinstance(ids, list) or len(ids) > 100
                or any(not isinstance(x, str) for x in ids) or len(set(ids)) != len(ids)):
            raise ValueError("QUERY_SEEDS_INVALID")
        current_ids = request.get("currentTaskIds")
        if (not isinstance(current_ids, list) or len(current_ids) > 20000
                or any(not isinstance(x, str) for x in current_ids)
                or len(set(current_ids)) != len(current_ids) or not set(ids).issubset(current_ids)):
            raise ValueError("QUERY_CURRENT_IDENTITIES_INVALID")
        current_ids = set(current_ids)
        seed_rows = [by_id[x] for x in ids if x in by_id and by_id[x]["status"] == "SOURCE_LINE_VERIFIED"]
        concepts = {t["object"] for row in seed_rows for t in row["tuples"]}
        # Bound the diagnostic snapshot to source-qualified neighbors of the actual query seeds.
        neighbors = [row for row in rows if row["taskId"] in current_ids and row["taskId"] not in ids
                     and row["status"] == "SOURCE_LINE_VERIFIED"
                     and any(t["object"] in concepts for t in row["tuples"])]
        documents = [{"candidateId": r["taskId"], "sourceRevision": r["sourceSha256"],
                      "sourceRef": r["sourceRef"]} for r in
                     (seed_rows + sorted(neighbors, key=lambda r: r["taskId"]))[:256]]
        revision = "diagnostic:" + sha(bm_raw + tax_raw + json.dumps(documents, sort_keys=True).encode())
    else:
        documents = bm["documents"]
    for doc in documents:
        row = by_id.get(doc["candidateId"])
        if not row or row["status"] != "SOURCE_LINE_VERIFIED" or row["sourceSha256"] != doc["sourceRevision"] or row["sourceRef"] != doc["sourceRef"]:
            raise ValueError("TASK_SOURCE_BINDING_MISMATCH")
        if not row["tuples"]:
            excluded.append(doc["candidateId"])
            continue
        participants = ["task:" + row["taskId"], "source:" + row["sourceRef"],
                        "cluster:" + str(row["cluster"])]
        roles = ["Task", "Source", "Cluster"]
        for t in row["tuples"]:
            if t["subject"] != row["taskId"] or t["sourceRevision"] != row["sourceSha256"] or t["status"] != "PROPOSAL_ONLY":
                raise ValueError("TUPLE_BINDING_MISMATCH")
            participants.append("concept:" + t["object"])
            roles.append("ProposedDomain")
        fid = sha(json.dumps([row["taskId"], row["sourceSha256"], participants, roles], separators=(",", ":")).encode())
        facts.append({"fact_id": fid, "graph_revision": revision, "checksum": fid,
                      "evidence_refs": [row["sourceRef"] + "@" + row["sourceSha256"]],
                      "participant_ids": participants, "participant_node_keys": participants,
                      "participant_roles": roles})
    if not facts and not stdin_mode:
        raise ValueError("EMPTY_GRAPH")
    if not facts:
        report = {"schema": "atlas.openspec-task-hypergraph-canary.v1", "graphRevision": revision,
                  "taxonomySha256": sha(tax_raw), "canonicalAuthority": False, "datastoreWrites": False,
                  "results": [{"query": request["query"], "status": "NO_QUALIFIED_DIAGNOSTIC_SEEDS", "converged": False}]}
        sys.stdout.buffer.write((json.dumps(report) + "\n").encode())
        return
    snapshot = build_snapshot(facts, graph_revision=revision)
    incidence = build_role_incidence_csr_v1(snapshot)
    entities, fact_ids = incidence["entityOrdinals"], incidence["factOrdinals"]
    h = sparse.csr_matrix((len(entities), len(fact_ids)), dtype="float64")
    role_matrices = {}
    for name, role in incidence["roles"].items():
        role_matrices[name] = sparse.csr_matrix((role["data"], role["indices"], role["indptr"]), shape=role["shape"])
        h += role_matrices[name]
    h.data[:] = 1
    spectral_report = spectral_diagnostic(h, [1.] * len(fact_ids), query_scoped=stdin_mode)
    task_nodes = {f["participant_node_keys"][0] for f in facts}
    results = []
    if stdin_mode:
        queries = [(request["query"], ["task:" + x for x in ids if "task:" + x in task_nodes][:5])]
    else:
        queries = []
        for lexical, dense in zip(bm["rankings"], eg["rankings"], strict=True):
            if lexical["query"] != dense["query"]:
                raise ValueError("QUERY_MISMATCH")
            ranked = [x["candidateId"] for x in lexical["hits"] + dense["hits"][:5]
                      if "task:" + x["candidateId"] in task_nodes]
            queries.append((lexical["query"], list(dict.fromkeys("task:" + x for x in ranked))[:5]))
    for query, seeds in queries:
        if not seeds:
            results.append({"query": query, "status": "NO_QUALIFIED_DIAGNOSTIC_SEEDS", "converged": False})
            continue
        ranking = rank_snapshot_hypergraph_ppr_v1(snapshot, seed_entities=seeds,
                   fact_weights={f: 1. for f in fact_ids},
                   allowed_roles=sorted(incidence["roles"]))
        # This diagnostic allows task-to-proposed-domain-to-task paths only.
        # Source and cluster hubs cannot independently connect tasks.
        transitions = [("Task", "ProposedDomain"), ("ProposedDomain", "Task")]
        entity_index = {entity: i for i, entity in enumerate(entities)}
        directed = hypergraph_role_personalized_pagerank_sparse_v1(
            role_matrices, [1.] * len(fact_ids), [entity_index[s] for s in seeds], transitions=transitions,
            max_iterations=200)
        scores = dict(zip(entities, map(float, directed["scores"])))
        top = sorted((n for n in task_nodes - set(seeds) if scores[n] > 0), key=lambda n: (-scores[n], n))[:5]
        witnesses, capped = bounded_observed_paths_v1(snapshot, seeds, max_hops=2, max_paths=512,
                                                       max_fanout=64, allowed_role_transitions=transitions)
        by_target = {w["target"]: w for w in witnesses}
        # A diffusion score can reach beyond the bounded witness search. Never
        # present such a score as a source-backed path.
        witnessed_top = [n for n in top if n in by_target]
        bounds = traversal_bounds(snapshot, seeds, task_nodes, transitions)
        results.append({"query": query, "seedCount": len(seeds), "seedEntities": seeds,
                        "converged": directed["converged"], "residualL1": directed["residualL1"],
                        "roleTransitions": transitions, "iterations": directed["iterations"], "maxIterations": 200,
                        "undirectedBaselineResidualL1": ranking["residualL1"],
                        "pathsCapped": capped, "bounds": bounds,
                        "unwitnessedTop5": [n for n in top if n not in by_target],
                        "expandedTop5": [
                            {"taskNode": n, "score": scores[n], "witness": by_target[n]} for n in witnessed_top]})
    report = {"schema": "atlas.openspec-task-hypergraph-canary.v1", "graphRevision": revision,
              "bm25Sha256": sha(bm_raw), "eg2Sha256": sha(eg_raw), "taxonomySha256": sha(tax_raw),
              "snapshotChecksum": snapshot.checksum, "incidenceChecksum": incidence["matrixChecksum"],
              "facts": len(facts), "entities": len(entities), "excludedWithoutDomain": excluded,
              "spectral": spectral_report,
              "results": results, "qualification": "PROPOSAL_ONLY_DIAGNOSTIC",
              "canonicalAuthority": False, "datastoreWrites": False, "relevanceJudgments": False}
    out = folder / "hypergraph-canary-v2.json"
    data = (json.dumps(report, indent=2, allow_nan=False) + "\n").encode()
    if stdin_mode:
        sys.stdout.buffer.write(data)
        return
    with out.open("xb") as f:
        f.write(data)
    print(json.dumps({"facts": len(facts), "entities": len(entities), "excluded": len(excluded),
                      "queries": len(results), "sha256": sha(data), "output": str(out)}))


if __name__ == "__main__":
    main()
