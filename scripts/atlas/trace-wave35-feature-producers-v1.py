"""Attach diagnostic producer evidence to the frozen query proposal, without store access."""
import hashlib
import json
from pathlib import Path

root = Path(".tmp/review")


def raw(name):
    return (root / name).read_bytes()


def sha(data):
    return hashlib.sha256(data).hexdigest()


def load(name):
    return json.loads(raw(name).decode("utf-8-sig"))


proposal = load("wave35-query-feature-proposal-v2-source-bound.json")
dense_name = "wave35-eg2-same-model-diagnostic-v1.json"
lexical_name = "wave35-triage-same-model-lexical-v1.json"
dense = load(dense_name)
lexical = load(lexical_name)
source = load("wave35-eg2-projection-input-v1.json")
receipt = load("wave35-same-model-features-v1.json")
assert sha(raw(dense_name)) == receipt["sameModelDiagnosticSha256"]
assert dense["querySha256"] == lexical["querySha256"] == proposal["identity"]["querySha256"]
assert dense["queryModelRevision"] == dense["documentModelRevision"] == receipt["modelRevision"]
assert sha(raw("wave35-eg2-projection-input-v1.json")) == lexical["sourceInputSha256"]
dv = {r["canonicalId"]: r for r in dense["rows"]}
lex = {r["canonicalId"]: r["score"] for r in lexical["scores"]}
docs = {r["canonicalId"]: r for r in source["rows"]}
assert len(dv) == len(lex) == len(docs) == len(proposal["rows"]) == 64
owners = {
    **{f"eg2_{d}_cos": ("same-model EG2 cosine", dense_name) for d in (768, 512, 256, 128)},
    "bm25_csr_norm": ("BM25 CPU reference, cohort maximum normalization", lexical_name),
    "byte_ngram_csr_norm": ("score_byte_ngrams_csr_torch_v1", "wave35-same-model-features-v1.arrow"),
    "user_term_weight_norm": ("plan_weighted_user_query_v1", "wave35-same-model-features-v1.arrow"),
    "byte_span_log_norm": ("source byte span normalization", "wave35-same-model-features-v1.arrow"),
}
producer_sources = {
    **{f"eg2_{d}_cos": ("scripts/atlas/evaluate-wave35-eg2-same-model-v1.mts",
                            "scripts/atlas/verify-wave35-same-model-dense-v1.mts") for d in (768, 512, 256, 128)},
    "bm25_csr_norm": ("scripts/atlas/build-wave35-triage-lexical-v1.mjs",
                      "scripts/atlas/sparse/lib/bm25-corpus-reference-v1.mjs",
                      "python/atlas_compute/qualified_rank_feature_projection_v1.py"),
    "byte_ngram_csr_norm": ("python/atlas_graph_runtime/eg2_obo_byte_ngram_8k_upsert_pipeline_v1.py",),
    "user_term_weight_norm": ("python/atlas_graph_runtime/tree_node_ppr_hmm_multihead_ranker_v1.py",
                              "python/atlas_compute/qualified_rank_feature_projection_v1.py"),
    "byte_span_log_norm": ("python/atlas_compute/qualified_rank_feature_projection_v1.py",),
}
recipes = {
    "bm25_csr_norm": "cohort-max-positive-v1",
    "byte_ngram_csr_norm": "existing-byte-ngram-csr-cpu-v1",
    "user_term_weight_norm": "weighted-term-substring-cap-div6-v1",
    "byte_span_log_norm": "min-one-log1p-byte-length-div10-v1",
}
source_hashes = {path: sha((Path(path)).read_bytes()) for paths in producer_sources.values() for path in paths}
refs = {name: sha(raw(name)) for _, name in owners.values()}
refs["wave35-query-feature-proposal-v2-source-bound.json"] = sha(raw("wave35-query-feature-proposal-v2-source-bound.json"))
rows = []
for row in proposal["rows"]:
    cid = row["canonicalId"]
    d = dv[cid]
    assert all(d[k] == row[k] for k in ("sourceRef", "sourceRevision", "workspaceRevision"))
    assert sha(docs[cid]["text"].encode()) == row["contentSha256"]
    evidence = {}
    for i, name in enumerate(proposal["featureNames"]):
        value = row["observations"][name]
        available = bool(row["featureMaskU16"] & (1 << i))
        assert available == (value is not None)
        if not available:
            evidence[name] = {"available": False, "reason": "NO_QUALIFIED_PRODUCER"}
            continue
        owner, ref = owners[name]
        if name.startswith("eg2_"):
            assert abs(value - d["cosines"][name]) < 1e-6
        evidence[name] = {"available": True, "producer": owner, "receipt": ref,
                          "receiptSha256": refs[ref],
                          "producerSourceHashes": {p: source_hashes[p] for p in producer_sources[name]},
                          "normalizationRecipe": recipes.get(name, "existing-mrl-prefix-l2-cosine-v1")}
    rows.append({"canonicalId": cid, "ordinal": row["ordinal"], "inputDigest": row["inputDigest"],
                 "documentVectorSha256": d["documentVectorSha256"], "documentInputSha256": d["inputSha256"],
                 "features": evidence})
out = {"schema": "atlas.wave35.feature-producer-trace.v2", "status": "DIAGNOSTIC_ONLY",
       "querySha256": receipt["querySha256"], "queryVectorSha256": receipt["queryVectorSha256"],
       "modelRevision": receipt["modelRevision"], "featureSchemaSha256": receipt["featureSchemaSha256"],
       "ordinalChecksum": receipt["ordinalChecksum"], "receipts": refs, "producerSourceHashes": source_hashes, "rows": rows,
       "canonicalDocumentVectorsVerified": False, "productionAdmission": False, "writesPerformed": False}
with (root / "wave35-feature-producer-trace-v2.json").open("x", encoding="utf-8") as f:
    json.dump(out, f, indent=2, allow_nan=False)
    f.write("\n")
print(json.dumps({"rows": len(rows), "status": out["status"], "writesPerformed": False}))
