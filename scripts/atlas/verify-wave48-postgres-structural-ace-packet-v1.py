"""Independently read back structural PDF packet bytes, masks and token count."""
import hashlib
import json
from pathlib import Path
import requests
import sys

ROOT = Path(__file__).resolve().parents[2]
BASE = ROOT / ".tmp/review/wave48-postgresql-local-index-v1"
sha = lambda b: hashlib.sha256(b).hexdigest()
raw = (BASE / "structural-ace-packet-v2.json").read_bytes()
report = json.loads(raw)
packet = report["packet"]
pdf = ROOT / "docs/.okf/dev/raw/postgresql-pgvector/postgresql_18_A4.pdf"
assert "sha256:" + sha(pdf.read_bytes()) == "sha256:" + packet["sourcePdfSha256"]
chunks_raw = (BASE / "structural-chunk-proposals-v1.ndjson").read_bytes()
chunks = list(map(json.loads, chunks_raw.splitlines()))
pages = {p["page"]: p for p in map(json.loads, (BASE / "pages.ndjson").read_bytes().splitlines())}
hybrid = json.loads((BASE / "structural-hybrid-v1.json").read_bytes())
assert report["packet"]["retrieval"]["hybridReceiptSha256"] == sha((BASE / "structural-hybrid-v1.json").read_bytes())
ordered_digest = sha(json.dumps([c["candidateId"] for c in chunks], separators=(",", ":")).encode())
assert packet["retrieval"]["ordinalMapSha256"] == ordered_digest
for feature in packet["rankingFeatures"]:
    c = chunks[feature["candidateOrdinal"]]
    assert c["candidateId"] == feature["candidateId"]
    assert feature["featureMaskU16"] == 0x1011
    assert feature["featureNames"] == ["eg2_768_cos", "bm25_csr_norm", "byte_span_log_norm"]
    assert len(feature["featureValues13D"]) == 13
    assert all(feature["featureValues13D"][i] is None for i in range(13) if i not in (0, 4, 12))
for evidence in packet["evidence"]:
    page = pages[evidence["page"]]
    page_bytes = page["text"].encode()
    lo, hi = evidence["startByte"], evidence["endByte"]
    span = page_bytes[lo:hi]
    assert sha(page_bytes) == page["sha256"]
    assert sha(span) == evidence["contentSha256"]
    assert span.decode()[:900] == evidence["text"]
    assert evidence["sourceRevision"] == "sha256:" + packet["sourcePdfSha256"]
rendered = requests.post("http://127.0.0.1:8090/apply-template",
    json={"messages": [{"role": "system", "content": "Use only these source excerpts. State uncertainty. Do not claim changes were made."},
            {"role": "user", "content": json.dumps(packet, ensure_ascii=False, separators=(",", ":"))}],
          "add_generation_prompt": True}, timeout=30).json()["prompt"]
tokens = requests.post("http://127.0.0.1:8090/tokenize",
    json={"content": rendered, "add_special": True, "parse_special": True}, timeout=30)
tokens.raise_for_status()
count = len(tokens.json()["tokens"])
assert count == report["actualPromptTokens"] and count <= 4096
result = {"schema": "atlas.wave48.postgres-structural-ace-readback.v1",
          "packetSha256": sha(raw), "evidenceCount": len(packet["evidence"]),
          "candidateCount": len(packet["rankingFeatures"]), "featureMasks": report["featureMasks"],
          "tupleWitnessCount": len(packet["engineeringConcept"]["relatedTupleIds"]),
          "actualPromptTokens": count, "inferencePerformed": False, "canonicalAuthority": False,
          "productionAdmission": False, "trainingEligible": False}
with (BASE / "structural-ace-readback-v2.json").open("x", encoding="utf8") as out:
    json.dump(result, out, indent=2)
print(json.dumps(result))
