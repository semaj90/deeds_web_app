"""Project a separate declaration proposal through the existing 13D owner, on CPU."""
import hashlib
import json
import os
import sys
from pathlib import Path
os.environ["CUDA_VISIBLE_DEVICES"] = ""
sys.path.insert(0, str(Path.cwd() / "python"))
sys.path.insert(0, str(Path.cwd()))
from atlas_compute.qualified_rank_feature_projection_v1 import project_qualified_lexical_rows_v1

root = Path(".tmp/review")
raw = (root / "wave35-declaration-proposal-v1.json").read_bytes()
proposal = json.loads(raw.decode("utf-8-sig"))
sha = lambda b: hashlib.sha256(b).hexdigest()
assert sha(proposal["query"].encode()) == proposal["querySha256"]
rows = proposal["rows"]
assert 1 <= len(rows) <= 32 and len({r["canonicalId"] for r in rows}) == len(rows)
for row in rows:
    assert sha(row["text"].encode()) == row["contentSha256"]
    row["sourceSpanBytes"] = row["byteEnd"] - row["byteStart"]
result = project_qualified_lexical_rows_v1(rows, proposal["query"])
depth_index = result["featureNames"].index("ast_depth_norm") if "featureNames" in result else 11
observations = [{"proposalId": r["canonicalId"], "sourceRef": r["sourceRef"],
    "sourceRevision": r["sourceRevision"], "workspaceRevision": r["workspaceRevision"],
    "startByte": r["byteStart"], "endByte": r["byteEnd"], "contentSha256": r["contentSha256"],
    "maskU16": sum(int(b) << i for i,b in enumerate(mask)),
    "depthValue": values[depth_index] if mask[depth_index] else None}
    for r, values, mask in zip(rows, result["values"], result["availability"], strict=True)]
receipt = {"schema":"atlas.wave35.declaration-feature-projection.v1", "proposalSha256":sha(raw),
    "querySha256":proposal["querySha256"], "featureSchemaSha256":result["featureSchemaSha256"],
    "observations":observations, "canonicalAuthority":False, "productionAdmission":False,
    "trainingEligible":False, "writesPerformed":False}
with (root / "wave35-declaration-feature-projection-v1.json").open("x",encoding="utf-8") as f:
    json.dump(receipt,f,indent=2); f.write("\n")
print(json.dumps({"rows":len(rows),"depthAvailable":sum(bool(o["maskU16"] & (1<<11)) for o in observations)}))
