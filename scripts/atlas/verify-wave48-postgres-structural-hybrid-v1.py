"""Check structural hybrid ranks, source hashes and weak-label metrics."""
import hashlib
import json
import math
from pathlib import Path

base = Path(__file__).resolve().parents[2] / ".tmp/review/wave48-postgresql-local-index-v1"
read = lambda n: (base / n).read_bytes()
sha = lambda b: hashlib.sha256(b).hexdigest()
raw = read("structural-hybrid-v1.json")
report = json.loads(raw)
assert sha(read("structural-chunk-proposals-v1.ndjson")) == report["structuralPayloadSha256"]
assert sha(read("structural-eg2-delta-v1.json")) == report["denseReceiptSha256"]
chunks = list(map(json.loads, read("structural-chunk-proposals-v1.ndjson").splitlines()))
pages = {p["page"]: p["text"].encode() for p in map(json.loads, read("pages.ndjson").splitlines())}
dense = json.loads(read("structural-eg2-delta-v1.json"))
prior = json.loads(read("eg2-full-receipt-v1.json"))
metrics = []
for e, d, p in zip(report["evaluations"], dense["evaluations"], prior["evaluations"], strict=True):
    assert e["query"] == d["query"] == p["query"]
    anchor = e["weakLabelAnchor"].lower()
    relevant = sum(anchor in c["text"].lower() for c in chunks)
    assert relevant == e["relevant"]
    scores = {}
    for lane in (d["top"], e["bm25"]["top"]):
        for rank, hit in enumerate(lane, 1):
            ordinal = hit["ordinal"]
            c = chunks[ordinal]
            span = pages[c["page"]][c["startByte"]:c["endByte"]]
            assert span == c["text"].encode() and sha(span) == c["contentSha256"]
            scores[ordinal] = scores.get(ordinal, 0) + 1 / (60 + rank)
    expected = sorted(scores, key=lambda i: (-scores[i], i))[:10]
    assert expected == [h["ordinal"] for h in e["rrf"]["top"]]
    for lane in ("bm25", "rrf"):
        gains = [int(anchor in chunks[h["ordinal"]]["text"].lower()) for h in e[lane]["top"]]
        ideal = sum(1 / math.log2(i + 2) for i in range(min(10, relevant)))
        recall = sum(gains) / relevant
        ndcg = sum(g / math.log2(i + 2) for i, g in enumerate(gains)) / ideal
        assert abs(recall - e[lane]["recallAt10"]) < 1e-12
        assert abs(ndcg - e[lane]["ndcgAt10"]) < 1e-12
        metrics.append((lane, recall, ndcg))
result = {"schema": "atlas.wave48.pdf-structural-hybrid-readback.v1", "inputSha256": sha(raw),
          "queries": len(report["evaluations"]), "metrics": {
              lane: {"meanRecallAt10": sum(r for l, r, n in metrics if l == lane) / len(report["evaluations"]),
                     "meanNdcgAt10": sum(n for l, r, n in metrics if l == lane) / len(report["evaluations"])}
              for lane in ("bm25", "rrf")}, "labelStatus": "WEAK_KEYWORD_ANCHORS",
          "canonicalAuthority": False, "productionAdmission": False, "trainingEligible": False}
with (base / "structural-hybrid-readback-v1.json").open("x", encoding="utf8") as out:
    json.dump(result, out, indent=2)
print(json.dumps(result))
