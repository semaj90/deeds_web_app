"""Independent dense reference and witness checks for the small diagnostic graph."""
import hashlib
import json
from pathlib import Path
import os
os.environ["CUDA_VISIBLE_DEVICES"] = ""
import numpy as np

base = Path(__file__).resolve().parents[2] / ".tmp/review"
sha = lambda b: hashlib.sha256(b).hexdigest()
raw = (base / "wave48-live-hyperedge-readback-v1.json").read_bytes()
rank = json.loads((base / "wave48-observed-role-ppr-v1.json").read_bytes())
bounds = json.loads((base / "wave48-observed-hyperedge-bounds-v2.json").read_bytes())
assert rank["inputSha256"] == bounds["inputSha256"] == sha(raw)
env = rank["envelope"]
assert rank["envelopeSha256"] == sha(json.dumps(env, sort_keys=True, separators=(",", ":")).encode())
assert not rank["graphAdmission"] and not bounds["graphAdmission"]
edges = {"fact:" + e["id"]: e for e in env["edges"]}
source_rows = json.loads(raw)["rows"]
expected = {(r["hyperedge_id"], r["member_type"] + ":" + r["member_id"], r["member_role"]) for r in source_rows}
actual = {(e["id"], m["type"] + ":" + m["id"], m["role"]) for e in edges.values() for m in e["members"]}
assert actual == expected
nodes = sorted({node for _, node, _ in actual})
index = {node: i for i, node in enumerate(nodes)}
transitions = {tuple(pair) for pair in env["allowedRoleTransitions"]}
matrix = np.zeros((len(nodes), len(nodes)))
for e in edges.values():
    for a in e["members"]:
        for b in e["members"]:
            if (a["role"], b["role"]) in transitions:
                matrix[index[a["type"] + ":" + a["id"]], index[b["type"] + ":" + b["id"]]] += 1
for i in range(len(nodes)):
    if matrix[i].sum():
        matrix[i] /= matrix[i].sum()
    else:
        matrix[i, i] = 1
seed = np.zeros(len(nodes))
tasks = sorted({node for _, node, role in actual if role == "Task"})
for task in tasks:
    seed[index[task]] = 1 / len(tasks)
reference = np.linalg.solve(np.eye(len(nodes)) - 0.85 * matrix.T, 0.15 * seed)
reported = dict(rank["result"]["roleRanking"]["scores"])
error = max(abs(reference[i] - reported[node]) for i, node in enumerate(nodes))
assert error < 1e-5
ordinal = bounds["ordinalMap"]
assert bounds["ordinalMapSha256"] == sha(json.dumps(ordinal, separators=(",", ":")).encode())
bits = bytes.fromhex(bounds["eligibilityBitmapHex"])
assert all(bits[i >> 3] & (1 << (i & 7)) for i in range(len(ordinal)))
for result in bounds["results"]:
    assert len(result["paths"]) <= 512
    for path in result["paths"]:
        assert len(path["steps"]) == path["hops"] <= result["depth"]
        for step in path["steps"]:
            e = edges[step["fact"]]
            members = {(m["type"].lower() + ":" + m["id"], m["role"]) for m in e["members"]}
            assert (step["from"], step["fromRole"]) in members
            assert (step["to"], step["toRole"]) in members
report = dict(schema="atlas.wave48.observed-graph-verification.v1", nodes=len(nodes),
    edges=len(edges), maxDensePprError=float(error), witnessesVerified=True,
    bitmapVerified=True, graphAdmission=False, productionAdmission=False)
with (base / "wave48-observed-graph-verification-v1.json").open("x", encoding="utf8") as f:
    json.dump(report, f, indent=2); f.write("\n")
print(json.dumps(report))
