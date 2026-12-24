"""Read back the bounded structural PDF ranking and weak-label metrics."""
import hashlib
import json
import math
from pathlib import Path

base = Path(__file__).resolve().parents[2] / ".tmp/review/wave48-postgresql-local-index-v1"
sha = lambda b: hashlib.sha256(b).hexdigest()
read = lambda n: (base / n).read_bytes()
old = list(map(json.loads, read("chunks.ndjson").splitlines()))
raw = read("structural-chunk-proposals-v1.ndjson")
new = list(map(json.loads, raw.splitlines()))
original = json.loads(read("eg2-full-receipt-v1.json"))
delta_raw = read("structural-eg2-delta-v1.json")
delta = json.loads(delta_raw)
assert sha(raw) == delta["structuralPayloadSha256"]
assert sha(read("eg2-full-receipt-v1.json")) == delta["originalReceiptSha256"]
key = lambda c: (c["page"], c["startByte"], c["endByte"], c["contentSha256"])
old_keys = {key(c) for c in old}
assert len({key(c) for c in new} & old_keys) == delta["unchangedChunksReused"]
assert all(sha(c["text"].encode()) == c["contentSha256"] for c in new)
metrics = []
for prior, result in zip(original["evaluations"], delta["evaluations"], strict=True):
    assert prior["query"] == result["query"]
    hits = result["top"]
    assert len(hits) == len({h["ordinal"] for h in hits}) == 10
    assert all(new[h["ordinal"]]["contentSha256"] == h["sha256"] for h in hits)
    assert all(a["score"] >= b["score"] for a, b in zip(hits, hits[1:]))
    retained = {key(old[h["ordinal"]]) for h in prior["top"]}
    cutoff = prior["top"][-1]["score"]
    complete = retained <= {key(c) for c in new} or hits[-1]["score"] > cutoff + 1e-6
    assert complete == result["completeTop10Bound"] and complete
    anchor = prior["weakLabelAnchor"].lower()
    total = sum(anchor in c["text"].lower() for c in new)
    gains = [int(anchor in new[h["ordinal"]]["text"].lower()) for h in hits]
    ideal = sum(1 / math.log2(i + 2) for i in range(min(10, total)))
    metrics.append({"query": result["query"], "relevant": total,
                    "recallAt10": sum(gains) / total if total else None,
                    "ndcgAt10": sum(g / math.log2(i + 2) for i, g in enumerate(gains)) / ideal if ideal else None})
report = {"schema": "atlas.wave48.postgres-structural-delta-readback.v1",
          "inputSha256": sha(delta_raw), "evaluations": metrics,
          "labelStatus": "WEAK_KEYWORD_ANCHORS", "canonicalAuthority": False,
          "productionAdmission": False, "trainingEligible": False}
with (base / "structural-eg2-delta-readback-v1.json").open("x", encoding="utf8") as out:
    json.dump(report, out, indent=2)
print(json.dumps({"queries": len(metrics), "meanNdcg": sum(m["ndcgAt10"] for m in metrics) / len(metrics),
                  "meanRecall": sum(m["recallAt10"] for m in metrics) / len(metrics)}))
