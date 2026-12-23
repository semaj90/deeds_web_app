"""Read back the same-model diagnostic against the frozen sources and Arrow bytes."""
import os
os.environ["CUDA_VISIBLE_DEVICES"] = ""
import hashlib
import json
import math
from pathlib import Path
import numpy as np
import pyarrow.ipc as ipc
from atlas_graph_runtime.tree_node_ppr_hmm_multihead_ranker_v1 import plan_weighted_user_query_v1
from atlas_graph_runtime.eg2_obo_byte_ngram_8k_upsert_pipeline_v1 import score_byte_ngrams_csr_torch_v1

root = Path(".tmp/review")
def read(name):
    raw = (root / name).read_bytes()
    return raw, json.loads(raw.decode("utf-8-sig"))
def sha(raw):
    return hashlib.sha256(raw).hexdigest()

_, receipt = read("wave35-same-model-features-v1.json")
same_raw, same = read("wave35-eg2-same-model-diagnostic-v1.json")
cohort_raw, cohort = read("lineage-query-replay-v10.json")
_, board = read("wave35-current-program-v2.json")
_, original = read("wave35-eg2-projection-input-v1.json")
_, lexical = read("wave35-triage-same-model-lexical-v1.json")
wire = (root / "wave35-same-model-features-v1.arrow").read_bytes()
assert sha(wire) == receipt["arrowSha256"] and sha(same_raw) == receipt["sameModelDiagnosticSha256"]
assert sha(cohort_raw) == receipt["cohortSha256"] == same["cohortSha256"]
assert same["queryModelRevision"] == same["documentModelRevision"] == receipt["modelRevision"]
task = next(t for t in board["tasks"] if t["taskKey"] == receipt["taskKey"])
query = task["text"]
assert sha(query.encode()) == receipt["querySha256"] == lexical["querySha256"] == same["querySha256"]
batch = ipc.open_stream(wire).read_next_batch()
assert batch.schema.metadata[b"atlas.query_vector_sha256"].decode() == same["queryVectorSha256"]
assert batch.schema.metadata[b"atlas.query_model_revision"] == batch.schema.metadata[b"atlas.document_model_revision"]
assert batch.schema.metadata[b"atlas.ordinal_checksum"].decode() == cohort["ordinalChecksum"]
members = sorted(cohort["corpusManifest"], key=lambda m: m["ordinal"])
ids = batch.column("canonical_id").to_pylist()
assert ids == [m["canonicalId"] for m in members] and len(set(ids)) == 64
assert batch.column("source_revision").to_pylist() == [m["sourceRevision"] for m in members]
assert batch.column("workspace_revision").to_pylist() == [m["workspaceRevision"] for m in members]
values = batch.column("rank_features_13d").values.to_numpy(zero_copy_only=False).reshape(64, 13)
masks = batch.column("feature_mask_u16").to_numpy(zero_copy_only=False)
assert np.isfinite(values).all() and all(int(m) == 0x143f for m in masks)
docs = {r["canonicalId"]: r for r in original["rows"]}
dense = {r["canonicalId"]: r for r in same["rows"]}
scores = {r["canonicalId"]: r["score"] for r in lexical["scores"]}
assert set(ids) == set(docs) == set(dense) == set(scores)
ngram = score_byte_ngrams_csr_torch_v1([docs[c]["text"] for c in ids], query, prefer_cuda=False)["scores"]
terms = plan_weighted_user_query_v1(query)["weightedTerms"]
maximum = max(scores.values())
for i, cid in enumerate(ids):
    for j, dim in enumerate((768, 512, 256, 128)):
        assert abs(float(values[i, j]) - dense[cid]["cosines"][f"eg2_{dim}_cos"]) < 1e-6
    assert abs(float(values[i, 4]) - (scores[cid] / maximum if maximum else 0)) < 1e-6
    assert abs(float(values[i, 5]) - float(ngram[i])) < 1e-6
    weight = min(1, sum(float(t["weight"]) for t in terms if t["term"] in docs[cid]["text"].lower()) / 6)
    assert abs(float(values[i, 10]) - weight) < 1e-6
    assert abs(float(values[i, 12]) - min(1, math.log1p(members[i]["byteEnd"] - members[i]["byteStart"]) / 10)) < 1e-6
    assert all(values[i, j] == 0 for j in (6, 7, 8, 9, 11))
out = {"schema": "atlas.wave35.same-model-features-readback.v1", "arrowSha256": sha(wire),
       "rows": 64, "mask": "0x143f", "availableCells": 512, "totalCells": 832,
       "sameModelIdentityVerified": True, "lexicalAndStructuralArithmeticVerified": True,
       "denseScoresMatchedProducerReceipt": True, "canonicalDocumentVectorsVerified": False,
       "productionAdmission": False, "writesPerformed": False}
with (root / "wave35-same-model-features-readback-v1.json").open("x", encoding="utf8") as f:
    json.dump(out, f, indent=2)
print(json.dumps(out))
