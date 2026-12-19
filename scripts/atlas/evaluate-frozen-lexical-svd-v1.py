"""Evaluate TF SVD over checksum-pinned frozen lexical rows, CPU only."""
import hashlib
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))
import numpy as np
from scipy import sparse
from threadpoolctl import threadpool_limits
from atlas_compute.sparse_lexical_svd_v1 import fit_lexical_svd_v1, score_lexical_svd_v1

source, expected, output = sys.argv[1:]
raw = Path(source).read_bytes()
if hashlib.sha256(raw).hexdigest() != expected:
    raise ValueError("LEXICAL_INPUT_DIGEST_MISMATCH")
out = (ROOT / output).resolve()
if not out.is_relative_to((ROOT / ".tmp/review").resolve()):
    raise ValueError("LEXICAL_OUTPUT_SCOPE_INVALID")
data = json.loads(raw)
if data["schema"] != "atlas.frozen-lexical-svd-input.v1" or data["authority"]["productionAdmission"]:
    raise ValueError("LEXICAL_INPUT_AUTHORITY_INVALID")
csr = data["csr"]
rows, vocab = csr["rows"], csr["vocabulary"]
indices, values, ptr = [], [], [0]
for i, row in enumerate(rows):
    if (row["ordinal"] != i or row["workspaceRevision"] != data["workspaceRevision"]
            or len(row["indices"]) != len(row["values"])
            or any(not 0 <= c < len(vocab) for c in row["indices"])):
        raise ValueError("LEXICAL_ROW_IDENTITY_INVALID")
    indices.extend(row["indices"])
    values.extend(row["values"])
    ptr.append(len(indices))
x = sparse.csr_matrix((values, indices, ptr), shape=(len(rows), len(vocab)), dtype=np.float64)
results = []
with threadpool_limits(limits=2):
    for rank in range(1, min(x.shape)):
        cases = []
        basis = fit_lexical_svd_v1(x, vocab, rank=rank)
        for query in data["queries"]:
            projection = score_lexical_svd_v1(basis, query["tokens"])
            scores = projection["scores"]
            order = np.lexsort((np.arange(len(rows)), -scores))
            positive = set(query["positiveCandidateIds"])
            first = next((i + 1 for i, j in enumerate(order) if rows[j]["candidateId"] in positive), None)
            cases.append({"caseId": query["caseId"], "queryAvailable": projection["queryAvailable"],
                          "firstPositiveRank": first if projection["queryAvailable"] else None})
        results.append({"rank": rank, "basisSha256": projection["basisSha256"], "cases": cases})
report = {"schema": "atlas.frozen-lexical-svd-diagnostic.v1", "inputSha256": expected,
          "workspaceRevision": data["workspaceRevision"], "ordinalMapChecksum": data["ordinalMapChecksum"],
          "vocabularyRevision": csr["vocabularyRevision"], "shape": list(x.shape), "nnz": x.nnz,
          "results": results, "productionAdmission": False, "writesPerformed": False,
          "labelStatus": "MANUAL_FIXTURE_EXPECTATION", "weighting": "term_frequency"}
payload = json.dumps(report, indent=2, allow_nan=False).encode()
with out.open("xb") as f:
    f.write(payload)
print(json.dumps({"output": str(out), "sha256": hashlib.sha256(payload).hexdigest(), "ranks": len(results)}))
