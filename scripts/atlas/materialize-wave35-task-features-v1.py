"""Materialize one real task query over the frozen 64-row diagnostic cohort, CPU only."""
import hashlib
import json
import math
from pathlib import Path
import os

os.environ["CUDA_VISIBLE_DEVICES"] = ""
from atlas_compute.qualified_rank_feature_projection_v1 import project_qualified_lexical_rows_v1
from atlas_graph_runtime.packed_feature_block_v1 import pack_bits_lsb0_v1, unpack_bit_lsb0_v1
import numpy as np
import pyarrow as pa
import pyarrow.ipc as ipc
import torch

ROOT = Path(".tmp/review")
def read(name):
    raw = (ROOT / name).read_bytes()
    return raw, json.loads(raw.decode("utf-8-sig"))
def sha(b):
    return hashlib.sha256(b).hexdigest()

cohort_raw, cohort = read("lineage-query-replay-v10.json")
queries_raw, queries = read("wave35-task-evaluation-proposals-v1.json")
eg_raw, eg = read("wave35-task-eg2-mrl-diagnostic-v2.json")
source_raw, source = read("wave35-eg2-projection-input-v1.json")
assert eg["status"] == "COMPLETE_DIAGNOSTIC" and eg["cohortSha256"] == sha(cohort_raw)
assert eg["queriesSha256"] == sha(queries_raw) and eg["ordinalChecksum"] == cohort["ordinalChecksum"]
query = queries["queries"][0]
result = eg["results"][0]
assert result["taskKey"] == query["taskKey"] and sha(query["query"].encode()) == result["querySha256"]
observations = {x["candidateId"]: x for x in result["observations"]}
members = {x["canonicalId"]: x for x in cohort["corpusManifest"]}
assert len(observations) == len(members) == len(source["rows"]) == 64
rows = []
for original in source["rows"]:
    cid = original["canonicalId"]
    member, observation = members[cid], observations[cid]
    assert observation["sourceRevision"] == original["sourceRevision"] == member["sourceRevision"]
    assert original["workspaceRevision"] == member["workspaceRevision"]
    assert sha(original["text"].encode()) == member["contentSha256"]
    pin = original["eg2Diagnostic"]["pin"]
    assert result["queryModelRevision"].endswith(pin["artifactManifestSha256"])
    assert eg["documentModelRevision"].startswith("eg2-trt-epcontext@sha256:")
    rows.append({**original, "bm25CsrScore": 0.0,
        "eg2Diagnostic": {**original["eg2Diagnostic"], "querySha256": result["querySha256"],
                          "cosines": observation["cosines"]}})

# The lexical scorer is computed by the existing JS CSR owner for this same query.
lex_raw, lex = read("wave35-task-lexical-canary-v1.json")
assert lex["querySha256"] == result["querySha256"] and lex["sourceInputSha256"] == sha(source_raw)
scores = {x["canonicalId"]: x["score"] for x in lex["scores"]}
assert set(scores) == set(members)
for row in rows:
    row["bm25CsrScore"] = scores[row["canonicalId"]]
projection = project_qualified_lexical_rows_v1(rows, query["query"])
values = np.asarray(projection["values"], dtype="<f4")
available = np.asarray(projection["availability"], dtype=bool)
assert values.shape == available.shape == (64, 13) and np.isfinite(values).all()
masks = np.asarray([sum(int(b) << i for i, b in enumerate(row)) for row in available], dtype="<u2")
bits = available.reshape(-1).tolist()
packed = pack_bits_lsb0_v1(bits)
assert all(unpack_bit_lsb0_v1(packed, i, len(bits)) == b for i, b in enumerate(bits))
ids = projection["identities"]
schema = pa.schema([("ordinal", pa.int64()), ("canonical_id", pa.string()),
    ("source_revision", pa.string()), ("workspace_revision", pa.string()),
    ("feature_mask_u16", pa.uint16()), ("rank_features_13d", pa.list_(pa.float32(), 13))],
    metadata={b"atlas.rank_schema_sha256": projection["featureSchemaSha256"].encode(),
              b"atlas.endianness": b"LITTLE_ENDIAN", b"atlas.bit_order": b"LSB0",
              b"atlas.query_sha256": result["querySha256"].encode(),
              b"atlas.ordinal_checksum": cohort["ordinalChecksum"].encode()})
batch = pa.RecordBatch.from_arrays([pa.array(range(64)), pa.array([x["canonicalId"] for x in ids]),
    pa.array([x["sourceRevision"] for x in ids]), pa.array([x["workspaceRevision"] for x in ids]),
    pa.array(masks, type=pa.uint16()), pa.FixedSizeListArray.from_arrays(pa.array(values.reshape(-1)), 13)], schema=schema)
sink = pa.BufferOutputStream()
with ipc.new_stream(sink, schema) as writer:
    writer.write_batch(batch)
wire = sink.getvalue().to_pybytes()
back = ipc.open_stream(wire).read_next_batch()
rv = back.column("rank_features_13d").values.to_numpy(zero_copy_only=False).reshape(64, 13)
assert np.array_equal(rv.view("<u4"), values.view("<u4"))
assert np.array_equal(back.column("feature_mask_u16").to_numpy(zero_copy_only=False), masks)
tensor = torch.from_numpy(rv.copy())
padded = torch.zeros((64, 16), dtype=torch.float32, device="cpu")
padded[:, :13] = tensor
assert torch.equal(padded[:, :13], tensor) and not bool(padded[:, 13:].any())
(ROOT / "wave35-task-feature-canary-v1.arrow").write_bytes(wire)
report = {"schema": "atlas.wave35.task-feature-canary.v1", "taskKey": query["taskKey"],
    "querySha256": result["querySha256"], "queryVectorSha256": result["workerVectorSha256"],
    "queryModelRevision": result["queryModelRevision"], "documentModelRevision": eg["documentModelRevision"],
    "ordinalChecksum": cohort["ordinalChecksum"], "inputSha256": sha(eg_raw),
    "lexicalReceiptSha256": sha(lex_raw), "arrowSha256": sha(wire), "arrowBytes": len(wire),
    "featureNames": projection["featureNames"], "featureSchemaSha256": projection["featureSchemaSha256"],
    "featureAvailableCounts": available.sum(axis=0).tolist(),
    "maskHistogram": {f"0x{int(m):04x}": int((masks == m).sum()) for m in np.unique(masks)},
    "availableCells": int(available.sum()), "totalCells": 64 * 13, "rows": 64,
    "arrowRoundtripExact": True, "atenCpuExact": True, "paddingZero": True,
    "provenance": {"0-3": "EG2 CPU query / TRT documents, diagnostic deviation",
        "4": "CPU BM25 CSR frozen cohort", "5": "byte ngram CPU producer",
        "10": "weighted query term producer", "12": "verified source span bytes"},
    "unavailable": ["obo_overlap", "tree_graphsage_cos", "ppr_score", "explicit_symbol_hit", "ast_depth_norm"],
    "canonicalAuthority": False, "productionAdmission": False, "trainingEligible": False}
(ROOT / "wave35-task-feature-canary-v1.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
print(json.dumps({k: report[k] for k in ("rows", "availableCells", "maskHistogram", "arrowBytes")}))
