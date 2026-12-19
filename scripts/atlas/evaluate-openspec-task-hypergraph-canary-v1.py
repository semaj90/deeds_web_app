"""Diagnostic role-preserving task/domain incidence on the shared retrieval canary."""
import hashlib
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))
from atlas_compute.nary_networkx_alignment_v1 import build_snapshot, build_role_incidence_csr_v1, rank_snapshot_hypergraph_ppr_v1
from atlas_compute.spectral_reference import hypergraph_spectral_sparse_v1
from atlas_compute.observed_hypergraph_ppr_v1 import bounded_observed_paths_v1
from scipy import sparse


def sha(data):
    return hashlib.sha256(data).hexdigest()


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
    for doc in bm["documents"]:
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
    if not facts:
        raise ValueError("EMPTY_GRAPH")
    snapshot = build_snapshot(facts, graph_revision=revision)
    incidence = build_role_incidence_csr_v1(snapshot)
    entities, fact_ids = incidence["entityOrdinals"], incidence["factOrdinals"]
    h = sparse.csr_matrix((len(entities), len(fact_ids)), dtype="float64")
    for role in incidence["roles"].values():
        h += sparse.csr_matrix((role["data"], role["indices"], role["indptr"]), shape=role["shape"])
    h.data[:] = 1
    spectral = hypergraph_spectral_sparse_v1(h, [1.] * len(fact_ids), dimensions=4)
    task_nodes = {f["participant_node_keys"][0] for f in facts}
    results = []
    for lexical, dense in zip(bm["rankings"], eg["rankings"], strict=True):
        if lexical["query"] != dense["query"]:
            raise ValueError("QUERY_MISMATCH")
        ranked = [x["candidateId"] for x in lexical["hits"] + dense["hits"][:5]
                  if "task:" + x["candidateId"] in task_nodes]
        seeds = list(dict.fromkeys("task:" + x for x in ranked))[:5]
        if not seeds:
            results.append({"query": lexical["query"], "status": "NO_QUALIFIED_DIAGNOSTIC_SEEDS"})
            continue
        ranking = rank_snapshot_hypergraph_ppr_v1(snapshot, seed_entities=seeds,
                   fact_weights={f: 1. for f in fact_ids},
                   allowed_roles=sorted(incidence["roles"]))
        scores = dict(ranking["scores"])
        top = sorted((n for n in task_nodes - set(seeds) if scores[n] > 0), key=lambda n: (-scores[n], n))[:5]
        witnesses, capped = bounded_observed_paths_v1(snapshot, seeds, max_hops=2, max_paths=512, max_fanout=64)
        by_target = {w["target"]: w for w in witnesses}
        results.append({"query": lexical["query"], "seedCount": len(seeds),
                        "converged": ranking["converged"], "residualL1": ranking["residualL1"],
                        "pathsCapped": capped, "expandedTop5": [
                            {"taskNode": n, "score": scores[n], "witness": by_target.get(n)} for n in top]})
    report = {"schema": "atlas.openspec-task-hypergraph-canary.v1", "graphRevision": revision,
              "bm25Sha256": sha(bm_raw), "eg2Sha256": sha(eg_raw), "taxonomySha256": sha(tax_raw),
              "snapshotChecksum": snapshot.checksum, "incidenceChecksum": incidence["matrixChecksum"],
              "facts": len(facts), "entities": len(entities), "excludedWithoutDomain": excluded,
              "spectral": {"eigenvalues": spectral["eigenvalues"].tolist(),
                           "boundaryGap": spectral["boundaryGap"],
                           "residualFrobenius": spectral["residualFrobenius"],
                           "components": spectral["components"]},
              "results": results, "qualification": "PROPOSAL_ONLY_DIAGNOSTIC",
              "canonicalAuthority": False, "datastoreWrites": False, "relevanceJudgments": False}
    out = folder / "hypergraph-canary-v2.json"
    data = (json.dumps(report, indent=2, allow_nan=False) + "\n").encode()
    with out.open("xb") as f:
        f.write(data)
    print(json.dumps({"facts": len(facts), "entities": len(entities), "excluded": len(excluded),
                      "queries": len(results), "sha256": sha(data), "output": str(out)}))


if __name__ == "__main__":
    main()
