"""Materialize diagnostic 13D observations without inventing workspace authority."""
import hashlib
import json
import math
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))
sys.path.insert(0, str(ROOT))
from atlas_graph_runtime.tree_node_ppr_hmm_multihead_ranker_v1 import (
    ATLAS_RANK_FEATURE_NAMES_V1, atlas_rank_feature_schema_sha256_v1,
    assemble_13d_candidate_feature_batch_v1, plan_weighted_user_query_v1,
)
from atlas_graph_runtime.eg2_obo_byte_ngram_8k_upsert_pipeline_v1 import score_byte_ngrams_csr_torch_v1

BASE = ROOT / ".tmp/review/wave48-postgresql-local-index-v1"


def sha(b):
    return hashlib.sha256(b).hexdigest()


def main():
    receipt = json.loads((BASE / "receipt.json").read_bytes())
    raw = (BASE / "chunks.ndjson").read_bytes()
    if sha(raw) != receipt["chunkPayloadSha256"]:
        raise ValueError("CORPUS_BINDING")
    chunks = list(map(json.loads, raw.splitlines()))
    dense = json.loads((BASE / "eg2-full-receipt-v1.json").read_bytes())
    sparse = json.loads((BASE / "bm25-full-v1.json").read_bytes())
    fusion = json.loads((BASE / "rrf-full-v1.json").read_bytes())
    if any(x["chunkPayloadSha256"] != receipt["chunkPayloadSha256"] for x in (dense, sparse, fusion)):
        raise ValueError("RANK_BINDING")
    rows = []
    for d, s, f in zip(dense["evaluations"], sparse["evaluations"], fusion["evaluations"], strict=True):
        if not d["query"] == s["query"] == f["query"]:
            raise ValueError("QUERY_BINDING")
        hits = f["top"]
        texts = []
        for h in hits:
            c = chunks[h["ordinal"]]
            if sha(c["text"].encode()) != h["sha256"] or h["sha256"] != c["contentSha256"]:
                raise ValueError("CHUNK_BINDING")
            texts.append(c["text"])
        grams = score_byte_ngrams_csr_torch_v1(texts, d["query"], prefer_cuda=False)["scores"]
        ds = {h["ordinal"]: h["score"] for h in d["top"]}
        ss = {h["ordinal"]: h["score"] for h in s["top"]}
        maximum = max(ss.values(), default=0)
        terms = plan_weighted_user_query_v1(d["query"])["weightedTerms"]
        observations = []
        for i, h in enumerate(hits):
            c = chunks[h["ordinal"]]
            values = dict.fromkeys(ATLAS_RANK_FEATURE_NAMES_V1)
            if h["ordinal"] in ds:
                values["eg2_768_cos"] = ds[h["ordinal"]]
            if h["ordinal"] in ss:
                values["bm25_csr_norm"] = ss[h["ordinal"]] / maximum if maximum > 0 else 0.0
            values["byte_ngram_csr_norm"] = float(grams[i])
            values["user_term_weight_norm"] = min(1.0, sum(float(t["weight"]) for t in terms
                if t["term"] in c["text"].lower()) / 6.0)
            values["byte_span_log_norm"] = min(1.0, math.log1p(c["endByte"] - c["startByte"]) / 10.0)
            observations.append(values)
        matrix, masks = assemble_13d_candidate_feature_batch_v1(observations)
        for i, h in enumerate(hits):
            rows.append({"querySha256": sha(d["query"].encode()), "candidateId": chunks[h["ordinal"]]["candidateId"],
                "contentSha256": h["sha256"], "values": matrix[i].tolist(),
                "maskU16": sum(int(bit) << j for j, bit in enumerate(masks[i]))})
    result = {"schema": "atlas.wave48.pdf-feature-diagnostic.v1", "featureNames": list(ATLAS_RANK_FEATURE_NAMES_V1),
        "featureSchemaSha256": atlas_rank_feature_schema_sha256_v1(), "chunkPayloadSha256": receipt["chunkPayloadSha256"],
        "rows": rows, "workspaceRevision": None, "qualification": "DIAGNOSTIC_ONLY",
        "canonicalAuthority": False, "productionAdmission": False, "trainingEligible": False}
    with (BASE / "feature-diagnostic-v1.json").open("x", encoding="utf8") as out:
        json.dump(result, out, indent=2)
    print(json.dumps({"rows": len(rows), "masks": sorted({hex(r["maskU16"]) for r in rows})}))


if __name__ == "__main__":
    main()
