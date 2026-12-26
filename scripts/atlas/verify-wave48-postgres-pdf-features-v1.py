"""Check diagnostic feature masks and score bindings against frozen retrieval receipts."""
import hashlib
import json
import math
from pathlib import Path
import sys

BASE = Path(__file__).resolve().parents[2] / ".tmp/review/wave48-postgresql-local-index-v1"
OUTPUT = Path(sys.argv[1]) if len(sys.argv) > 1 else BASE / "feature-readback-v1.json"
if OUTPUT.parent.resolve() != BASE.resolve() or not OUTPUT.name.startswith("feature-readback-v") or OUTPUT.suffix != ".json":
    raise ValueError("SCRATCH_OUTPUT_REQUIRED")


def sha(b):
    return hashlib.sha256(b).hexdigest()


def main():
    read = lambda name: json.loads((BASE / name).read_bytes())
    receipt, features = read("receipt.json"), read("feature-diagnostic-v1.json")
    raw = (BASE / "chunks.ndjson").read_bytes()
    if sha(raw) != receipt["chunkPayloadSha256"] or features["chunkPayloadSha256"] != sha(raw):
        raise ValueError("CORPUS_BINDING")
    chunks = {c["candidateId"]: c for c in map(json.loads, raw.splitlines())}
    dense, sparse, fusion = (read(n) for n in ("eg2-full-receipt-v1.json", "bm25-full-v1.json", "rrf-full-v1.json"))
    expected_names = ["eg2_768_cos", "eg2_512_cos", "eg2_256_cos", "eg2_128_cos",
        "bm25_csr_norm", "byte_ngram_csr_norm", "obo_overlap", "tree_graphsage_cos",
        "ppr_score", "explicit_symbol_hit", "user_term_weight_norm", "ast_depth_norm", "byte_span_log_norm"]
    if features["featureNames"] != expected_names:
        raise ValueError("ABI_ORDER")
    rows = {(r["querySha256"], r["candidateId"]): r for r in features["rows"]}
    if len(rows) != len(features["rows"]):
        raise ValueError("DUPLICATE_ROW")
    checked = 0
    for d, s, f in zip(dense["evaluations"], sparse["evaluations"], fusion["evaluations"], strict=True):
        if not d["query"] == s["query"] == f["query"]:
            raise ValueError("QUERY_BINDING")
        q = sha(d["query"].encode())
        ds = {h["ordinal"]: h["score"] for h in d["top"]}
        ss = {h["ordinal"]: h["score"] for h in s["top"]}
        maximum = max(ss.values(), default=0)
        for hit in f["top"]:
            c = hit["ordinal"]
            candidates = [v for v in chunks.values() if v["ordinal"] == c]
            if len(candidates) != 1:
                raise ValueError("ORDINAL")
            chunk = candidates[0]
            row = rows[(q, chunk["candidateId"])]
            if row["contentSha256"] != sha(chunk["text"].encode()) or row["contentSha256"] != hit["sha256"]:
                raise ValueError("CONTENT_BINDING")
            mask = (1 if c in ds else 0) | (16 if c in ss else 0) | (1 << 5) | (1 << 10) | (1 << 12)
            vals = row["values"]
            if row["maskU16"] != mask or len(vals) != 13:
                raise ValueError("MASK")
            if any(not math.isfinite(v) or (not mask & (1 << j) and v != 0) for j, v in enumerate(vals)):
                raise ValueError("MISSING_VALUE")
            expected = {12: min(1, math.log1p(chunk["endByte"]-chunk["startByte"])/10)}
            if c in ds:
                expected[0] = ds[c]
            if c in ss:
                expected[4] = ss[c]/maximum if maximum > 0 else 0
            if any(abs(vals[j]-v) > 1e-6 for j, v in expected.items()):
                raise ValueError("SCORE_BINDING")
            checked += 1
    if checked != len(rows):
        raise ValueError("ROW_COUNT")
    report = {"schema": "atlas.wave48.pdf-feature-readback.v1", "rowsChecked": checked,
        "featurePayloadSha256": sha((BASE/"feature-diagnostic-v1.json").read_bytes()),
        "scope": "LOCAL_DIAGNOSTIC", "workspaceQualified": False, "productionAdmission": False}
    with OUTPUT.open("x", encoding="utf8") as out:
        json.dump(report, out, indent=2)
    print(json.dumps(report))


if __name__ == "__main__":
    main()
