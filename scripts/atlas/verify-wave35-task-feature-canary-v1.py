"""Independent readback of the bounded query feature Arrow artifact."""
import hashlib
import json
from pathlib import Path
import numpy as np
import pyarrow.ipc as ipc

root = Path(".tmp/review")
def read(name):
    raw = (root / name).read_bytes()
    return raw, json.loads(raw.decode("utf-8-sig"))
def sha(b):
    return hashlib.sha256(b).hexdigest()

_, cohort = read("lineage-query-replay-v10.json")
_, queries = read("wave35-task-evaluation-proposals-v1.json")
_, dense = read("wave35-task-eg2-mrl-diagnostic-v2.json")
lex_raw, lexical = read("wave35-task-lexical-canary-v1.json")
receipt_raw, receipt = read("wave35-task-feature-canary-v1.json")
wire = (root / "wave35-task-feature-canary-v1.arrow").read_bytes()
assert sha(wire) == receipt["arrowSha256"] and sha(lex_raw) == receipt["lexicalReceiptSha256"]
query = queries["queries"][0]
result = dense["results"][0]
assert sha(query["query"].encode()) == receipt["querySha256"] == result["querySha256"] == lexical["querySha256"]
assert result["workerVectorSha256"] == receipt["queryVectorSha256"]
batch = ipc.open_stream(wire).read_next_batch()
assert batch.schema.metadata[b"atlas.query_sha256"].decode() == receipt["querySha256"]
assert batch.schema.metadata[b"atlas.ordinal_checksum"].decode() == cohort["ordinalChecksum"]
assert batch.schema.field("feature_mask_u16").type.bit_width == 16
ids = batch.column("canonical_id").to_pylist()
members = sorted(cohort["corpusManifest"], key=lambda r: r["ordinal"])
assert ids == [m["canonicalId"] for m in members] and len(set(ids)) == 64
assert batch.column("source_revision").to_pylist() == [m["sourceRevision"] for m in members]
assert batch.column("workspace_revision").to_pylist() == [m["workspaceRevision"] for m in members]
masks = batch.column("feature_mask_u16").to_numpy(zero_copy_only=False)
values = batch.column("rank_features_13d").values.to_numpy(zero_copy_only=False).reshape(64, 13)
assert np.isfinite(values).all() and all(int(m) == 0x143f for m in masks)
observations = {r["candidateId"]: r for r in result["observations"]}
scores = {r["canonicalId"]: r["score"] for r in lexical["scores"]}
maximum = max(scores.values())
for i, cid in enumerate(ids):
    for j, dim in enumerate((768, 512, 256, 128)):
        assert abs(float(values[i, j]) - observations[cid]["cosines"][f"eg2_{dim}_cos"]) < 1e-6
    assert abs(float(values[i, 4]) - (scores[cid] / maximum if maximum else 0)) < 1e-6
    assert all(values[i, j] == 0 for j in (6, 7, 8, 9, 11))
    assert abs(float(values[i, 12]) - min(1, np.log1p(members[i]["byteEnd"] - members[i]["byteStart"]) / 10)) < 1e-6
out = {"schema": "atlas.wave35.task-feature-readback.v1", "receiptSha256": sha(receipt_raw),
       "arrowSha256": sha(wire), "rows": len(ids), "mask": "0x143f",
       "identityAndDenseLexicalSpanVerified": True, "ngramAndWeightIndependentRecompute": False,
       "productionAdmission": False, "writesPerformed": False}
(root / "wave35-task-feature-readback-v1.json").write_text(json.dumps(out, indent=2) + "\n", encoding="utf-8")
print(json.dumps(out))
