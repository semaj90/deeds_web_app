"""Build a diagnostic Arrow cohort using one verified CPU model for both sides."""
import os
os.environ["CUDA_VISIBLE_DEVICES"] = ""
import hashlib
import json
import math
from pathlib import Path
import numpy as np
import pyarrow as pa
import pyarrow.ipc as ipc
from atlas_compute.qualified_rank_feature_projection_v1 import project_qualified_lexical_rows_v1

root = Path(".tmp/review")
def read(name):
    raw = (root / name).read_bytes()
    return raw, json.loads(raw.decode("utf-8-sig"))
def sha(raw):
    return hashlib.sha256(raw).hexdigest()

cohort_raw, cohort = read("lineage-query-replay-v10.json")
input_raw, original = read("wave35-eg2-projection-input-v1.json")
same_raw, same = read("wave35-eg2-same-model-diagnostic-v1.json")
_, board = read("wave35-current-program-v2.json")
_, lexical = read("wave35-triage-same-model-lexical-v1.json")
task = next(t for t in board["tasks"] if t["taskKey"] == same["taskKey"])
query = {"taskKey": task["taskKey"], "query": task["text"]}
assert lexical["taskKey"] == same["taskKey"] and lexical["ordinalChecksum"] == cohort["ordinalChecksum"]
assert lexical["sourceInputSha256"] == sha(input_raw)
assert sha(query["query"].encode()) == same["querySha256"] == lexical["querySha256"]
assert same["taskKey"] == query["taskKey"]
assert same["cohortSha256"] == sha(cohort_raw) and same["inputSha256"] == sha(input_raw)
assert same["ordinalChecksum"] == cohort["ordinalChecksum"]
assert same["queryModelRevision"] == same["documentModelRevision"]
members = {m["canonicalId"]: m for m in cohort["corpusManifest"]}
vectors = {r["canonicalId"]: r for r in same["rows"]}
scores = {r["canonicalId"]: r["score"] for r in lexical["scores"]}
assert len(members) == len(vectors) == len(scores) == len(original["rows"]) == 64
assert set(members) == set(vectors) == set(scores)
rows = []
for row in original["rows"]:
    cid = row["canonicalId"]
    m, v = members[cid], vectors[cid]
    assert all(row[k] == m[k] == v[k] for k in ("sourceRef", "sourceRevision", "workspaceRevision"))
    assert sha(row["text"].encode()) == m["contentSha256"]
    expected = f"title: {row['sourceRef']} | text: {row['text'].strip()}"
    assert sha(expected.encode()) == v["inputSha256"]
    assert all(math.isfinite(x) and -1.000001 <= x <= 1.000001 for x in v["cosines"].values())
    rows.append({**row, "bm25CsrScore": scores[cid], "eg2Diagnostic": {
        **row["eg2Diagnostic"], "querySha256": same["querySha256"], "cosines": v["cosines"]}})
projection = project_qualified_lexical_rows_v1(rows, query["query"])
values = np.asarray(projection["values"], dtype="<f4")
available = np.asarray(projection["availability"], dtype=bool)
masks = np.asarray([sum(int(b) << i for i, b in enumerate(row)) for row in available], dtype="<u2")
assert values.shape == available.shape == (64, 13) and np.isfinite(values).all()
schema = pa.schema([("ordinal", pa.int64()), ("canonical_id", pa.string()),
    ("source_revision", pa.string()), ("workspace_revision", pa.string()),
    ("feature_mask_u16", pa.uint16()), ("rank_features_13d", pa.list_(pa.float32(), 13))],
    metadata={b"atlas.rank_schema_sha256": projection["featureSchemaSha256"].encode(),
        b"atlas.endianness": b"LITTLE_ENDIAN", b"atlas.bit_order": b"LSB0",
        b"atlas.query_sha256": same["querySha256"].encode(),
        b"atlas.query_vector_sha256": same["queryVectorSha256"].encode(),
        b"atlas.query_model_revision": same["queryModelRevision"].encode(),
        b"atlas.document_model_revision": same["documentModelRevision"].encode(),
        b"atlas.ordinal_checksum": cohort["ordinalChecksum"].encode()})
ids = projection["identities"]
batch = pa.RecordBatch.from_arrays([pa.array(range(64)), pa.array([x["canonicalId"] for x in ids]),
    pa.array([x["sourceRevision"] for x in ids]), pa.array([x["workspaceRevision"] for x in ids]),
    pa.array(masks, type=pa.uint16()), pa.FixedSizeListArray.from_arrays(pa.array(values.reshape(-1)), 13)], schema=schema)
sink = pa.BufferOutputStream()
with ipc.new_stream(sink, schema) as writer:
    writer.write_batch(batch)
wire = sink.getvalue().to_pybytes()
with (root / "wave35-same-model-features-v1.arrow").open("xb") as f:
    f.write(wire)
report = {"schema": "atlas.wave35.same-model-features.v1", "taskKey": same["taskKey"],
    "querySha256": same["querySha256"], "queryVectorSha256": same["queryVectorSha256"],
    "modelRevision": same["queryModelRevision"], "sameModelDiagnosticSha256": sha(same_raw),
    "cohortSha256": sha(cohort_raw), "ordinalChecksum": cohort["ordinalChecksum"],
    "arrowSha256": sha(wire), "featureNames": projection["featureNames"],
    "featureSchemaSha256": projection["featureSchemaSha256"], "rows": 64,
    "availableCells": int(available.sum()), "totalCells": 832,
    "maskHistogram": {f"0x{int(m):04x}": int((masks == m).sum()) for m in np.unique(masks)},
    "qualification": "DIAGNOSTIC_ONLY_NOT_CANONICAL_DOCUMENT_VECTORS",
    "canonicalAuthority": False, "productionAdmission": False, "trainingEligible": False}
with (root / "wave35-same-model-features-v1.json").open("x", encoding="utf8") as f:
    json.dump(report, f, indent=2)
print(json.dumps({k: report[k] for k in ("rows", "availableCells", "maskHistogram")}))
