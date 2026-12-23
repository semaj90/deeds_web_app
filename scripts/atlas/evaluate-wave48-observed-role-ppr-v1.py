"""Read-only role-directed PPR diagnostic over the frozen PG readback."""
import hashlib
import json
import os
from pathlib import Path
import sys

os.environ["CUDA_VISIBLE_DEVICES"] = ""
root = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(root / "python"), str(root)]
from atlas_compute.observed_hypergraph_ppr_v1 import rank_observed_hypergraph_v1

base = root / ".tmp/review"
raw = (base / "wave48-live-hyperedge-readback-v1.json").read_bytes()
digest = lambda b: hashlib.sha256(b).hexdigest()
data = json.loads(raw)
if not data["matchesHistoricalRows"] or data["graphAdmission"] or data["writesPerformed"]:
    raise ValueError("READBACK_NOT_DIAGNOSTIC")
groups = {}
for row in data["rows"]:
    groups.setdefault(row["hyperedge_id"], []).append(row)
edges = []
for key, rows in sorted(groups.items()):
    rows.sort(key=lambda r: r["ordinal"])
    head = rows[0]
    fields = ("graph_revision", "workspace_revision", "source_revision", "checksum", "lifecycle")
    if any(any(r[f] != head[f] for f in fields) for r in rows):
        raise ValueError("EDGE_BINDING")
    edges.append(dict(id=key, graphRevision=head["graph_revision"],
        workspaceRevision=head["workspace_revision"], sourceRevision=head["source_revision"],
        lifecycle=head["lifecycle"], checksum=head["checksum"], evidenceRefs=head["evidence_refs"],
        members=[dict(id=r["member_id"], type=r["member_type"], role=r["member_role"],
                      ordinal=r["ordinal"]) for r in rows]))
graph = {e["graphRevision"] for e in edges}
workspace = {e["workspaceRevision"] for e in edges}
if len(graph) != 1 or len(workspace) != 1:
    raise ValueError("MIXED_SCOPE")
envelope = dict(schema="atlas.observed-hypergraph-input.v1", canonicalAuthority=False,
    writesPerformed=False, graphRevision=graph.pop(), workspaceRevision=workspace.pop(), edges=edges,
    allowedRoleTransitions=[["Task", "SourceChunk"], ["SourceChunk", "Task"]])
result = rank_observed_hypergraph_v1(envelope, role_max_iterations=128)
scores = result["roleRanking"]["scores"]
if abs(sum(s for _, s in scores) - 1) > 1e-8 or not result["roleRanking"]["converged"]:
    raise ValueError(f"PPR_NOT_CONVERGED sum={sum(s for _, s in scores)} residual={result['roleRanking']['residualL1']} converged={result['roleRanking']['converged']}")
report = dict(schema="atlas.wave48.observed-role-ppr.v1", roleMaxIterations=128, inputSha256=digest(raw),
              envelopeSha256=digest(json.dumps(envelope, sort_keys=True, separators=(",", ":")).encode()),
              envelope=envelope, result=result, graphAdmission=False, productionAdmission=False)
with (base / "wave48-observed-role-ppr-v1.json").open("x", encoding="utf8") as f:
    json.dump(report, f, indent=2, allow_nan=False)
    f.write("\n")
print(json.dumps(dict(edges=len(edges), chunks=len(result["chunkScoreProposals"]),
                      converged=True, graphAdmission=False)))
