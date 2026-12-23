"""Verify proposed token windows against their original page bytes and identities."""
import hashlib
import json
from pathlib import Path
import sys

root = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(root / "python"), str(root)]
from atlas_doc_coordinate import chunk_evidence_revision, external_doc_chunk_id_v2
from atlas_graph_runtime.eg2_onnx_adapter_v1 import (
    DEFAULT_EG2_ONNX_DIR, _load_cached_tokenizer, load_task_prompts)

sha = lambda b: hashlib.sha256(b).hexdigest()
base = root / ".tmp/review"
snapshot = root / ".okf/docs/dspy/snapshots/20261218T045258Z-053564a1211d"
manifest = json.loads((snapshot / "manifest.json").read_bytes())
pages = {p["canonicalUrl"]: p for p in manifest["pages"]}
parents = {}
for line in (base / "wave48-dspy-ingestion-v2/pages.ndjson").read_bytes().splitlines():
    row = json.loads(line)
    for c in row["chunks"]:
        parents[c["chunkId"]] = (row, c)
receipt = json.loads((base / "wave48-dspy-token-windows-receipt-v1.json").read_bytes())
raw = (base / "wave48-dspy-token-windows-v1.ndjson").read_bytes()
assert sha(raw) == receipt["childrenSha256"]
assert sha((DEFAULT_EG2_ONNX_DIR / "tokenizer.json").read_bytes()) == receipt["tokenizerSha256"]
tokenizer = _load_cached_tokenizer(str(DEFAULT_EG2_ONNX_DIR / "tokenizer.json"))
prefix = load_task_prompts()["Document"]
groups = {}
for line in raw.splitlines():
    child = json.loads(line)
    row, parent = parents[child["parentChunkId"]]
    page = pages[child["sourceUrl"]]
    source = (snapshot / page["artifactRefs"]["normalizedText"]).read_bytes()
    start, end = child["startByte"], child["endByte"]
    assert parent["startByte"] <= start < end <= parent["endByte"]
    assert source[start:end] == child["text"].encode()
    assert sha(source[start:end]) == child["contentSha256"]
    assert len(tokenizer.encode(prefix + child["text"].strip()).ids) == child["formattedTokens"] <= 512
    groups.setdefault(child["parentChunkId"], []).append(child)
for key, children in groups.items():
    row, parent = parents[key]
    assert children[0]["startByte"] == parent["startByte"] and children[-1]["endByte"] == parent["endByte"]
    for i, child in enumerate(children):
        if i:
            assert children[i-1]["startByte"] < child["startByte"] <= children[i-1]["endByte"]
        revision = chunk_evidence_revision(page_evidence_revision=row["sourceRevision"], ordinal=i,
            start_byte=child["startByte"], end_byte=child["endByte"], chunk_checksum=child["contentSha256"])
        assert revision == child["evidenceRevision"]
        assert external_doc_chunk_id_v2(source_id=manifest["corpusId"], chunk_evidence_revision=revision) == child["chunkId"]
assert len(groups) == receipt["oversizedParents"]
assert sum(map(len, groups.values())) == receipt["proposedChildren"]
out = dict(schema="atlas.wave48.dspy-token-window-readback.v1", inputSha256=sha(raw),
    verifiedParents=len(groups), verifiedChildren=sum(map(len, groups.values())),
    sourceCoverageContinuous=True, maxTokens=512, productionAdmission=False)
with (base / "wave48-dspy-token-window-readback-v1.json").open("x", encoding="utf8") as f:
    json.dump(out, f, indent=2); f.write("\n")
print(json.dumps(out))
