"""Independently validate source bindings and reported known-item metrics."""
import hashlib
import json
import argparse
from pathlib import Path
import math
from urllib.parse import urlsplit

root = Path(__file__).resolve().parents[2]
base = root / ".tmp/review"
sha = lambda b: hashlib.sha256(b).hexdigest()
parser = argparse.ArgumentParser()
parser.add_argument("--token-windows", action="store_true")
args = parser.parse_args()
raw = (base / ("wave48-dspy-window-eg2-v1.json" if args.token_windows else "wave48-dspy-full-chunks-eg2-v1.json")).read_bytes()
report = json.loads(raw)
proposal = (base / "wave48-dspy-ingestion-v2/pages.ndjson").read_bytes()
snapshot = root / ".okf/docs/dspy/snapshots/20261218T045258Z-053564a1211d"
manifest = (snapshot / "manifest.json").read_bytes()
assert sha(proposal) == report["proposalSha256"] and sha(manifest) == report["snapshotSha256"]
pages = {p["canonicalUrl"]: p for p in json.loads(manifest)["pages"]}
chunks = {c["chunkId"]: (r["page"]["url"], c) for r in map(json.loads, proposal.splitlines()) for c in r["chunks"]}
if args.token_windows:
    chunks = {c["chunkId"]: (c["sourceUrl"], c) for c in map(json.loads,
        (base / "wave48-dspy-token-windows-v1.ndjson").read_bytes().splitlines())}
assert len(report["cohort"]) == len({r["id"] for r in report["cohort"]}) == 64
for item in report["cohort"]:
    url, c = chunks[item["id"]]
    assert url == item["url"] and item["revision"] == c["evidenceRevision"]
    page = pages[url]
    source = (snapshot / page["artifactRefs"]["normalizedText"]).read_bytes()
    assert "sha256:" + sha(source) == page["normalizedTextSha256"]
    assert source[item["start"]:item["end"]] == c["text"].encode()
    assert sha(c["text"].encode()) == c["contentSha256" if args.token_windows else "chunkChecksum"]
for metric in report["metrics"].values():
    ranks = metric["ranks"]
    assert len(ranks) == 64 and all(type(r) is int and 1 <= r <= 64 for r in ranks)
    assert metric["recallAt1"] == sum(r <= 1 for r in ranks) / 64
    assert metric["recallAt10"] == sum(r <= 10 for r in ranks) / 64
    assert abs(metric["mrr"] - sum(1/r for r in ranks) / 64) < 1e-12
assert not report["productionAdmission"] and not report["writesPerformed"]
out = dict(schema="atlas.wave48.dspy-full-chunk-readback.v1", inputSha256=sha(raw),
           verifiedSourceSpans=64, metricRecalculation=True, labelStatus=report["labelStatus"],
           productionAdmission=False)
output = "wave48-dspy-window-readback-v1.json" if args.token_windows else "wave48-dspy-full-chunks-readback-v1.json"
with (base / output).open("x", encoding="utf8") as f:
    json.dump(out, f, indent=2); f.write("\n")
print(json.dumps(out))
