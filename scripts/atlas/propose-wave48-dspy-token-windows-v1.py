"""Prepare byte-exact, EG2-token-bounded child proposals for oversized chunks."""
import hashlib
import json
from pathlib import Path
import sys

root = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(root / "python"), str(root)]
from atlas_doc_coordinate import chunk_evidence_revision, external_doc_chunk_id_v2
from atlas_graph_runtime.eg2_onnx_adapter_v1 import (
    DEFAULT_EG2_ONNX_DIR, _load_cached_tokenizer, load_task_prompts, source_token_spans_v1)
from atlas_dspy_corpus_config_v1 import qualified_dspy_snapshot_version_v1

sha = lambda b: hashlib.sha256(b).hexdigest()
base = root / ".tmp/review"
snapshot = root / ".okf/docs/dspy/snapshots/20261218T045258Z-053564a1211d"
assert qualified_dspy_snapshot_version_v1(snapshot) == "3.5.0"
manifest = json.loads((snapshot / "manifest.json").read_bytes())
pages = {p["canonicalUrl"]: p for p in manifest["pages"]}
proposal = base / "wave48-dspy-ingestion-v2"
raw = (proposal / "pages.ndjson").read_bytes()
receipt = json.loads((proposal / "receipt.json").read_bytes())
assert receipt["pagesSha256"] == "sha256:" + sha(raw)
tokenizer = _load_cached_tokenizer(str(DEFAULT_EG2_ONNX_DIR / "tokenizer.json"))
prefix = load_task_prompts()["Document"]
records, oversized, parents = [], 0, 0
for line in raw.splitlines():
    row = json.loads(line)
    page = pages[row["page"]["url"]]
    source = (snapshot / page["artifactRefs"]["normalizedText"]).read_bytes()
    assert page["normalizedTextSha256"] == "sha256:" + sha(source)
    for c in row["chunks"]:
        parents += 1
        text = c["text"]
        assert source[c["startByte"]:c["endByte"]] == text.encode()
        count = len(tokenizer.encode(prefix + text.strip()).ids)
        if count <= 512:
            continue
        oversized += 1
        spans = source_token_spans_v1(text, tokenizer, prefix=prefix, max_tokens=512, overlap_tokens=64)
        for ordinal, span in enumerate(spans):
            part = text[span["startChar"]:span["endChar"]]
            start, end = c["startByte"] + span["startByte"], c["startByte"] + span["endByte"]
            assert source[start:end] == part.encode()
            checksum = sha(part.encode())
            # The page revision and absolute span bind each child; parent linkage remains explicit.
            revision = chunk_evidence_revision(page_evidence_revision=row["sourceRevision"], ordinal=ordinal,
                start_byte=start, end_byte=end, chunk_checksum=checksum)
            identity = external_doc_chunk_id_v2(source_id=manifest["corpusId"], chunk_evidence_revision=revision)
            records.append(dict(chunkId=identity, parentChunkId=c["chunkId"], sourceUrl=page["canonicalUrl"],
                pageRevision=row["sourceRevision"], evidenceRevision=revision, startByte=start, endByte=end,
                contentSha256=checksum, formattedTokens=span["formattedTokens"], text=part))
assert len({r["chunkId"] for r in records}) == len(records)
out = base / "wave48-dspy-token-windows-v1.ndjson"
with out.open("x", encoding="utf8", newline="\n") as f:
    for r in records:
        f.write(json.dumps(r, ensure_ascii=False, separators=(",", ":")) + "\n")
report = dict(schema="atlas.wave48.dspy-token-windows.v1", parentChunks=parents, oversizedParents=oversized,
    proposedChildren=len(records), maxFormattedTokens=max(r["formattedTokens"] for r in records),
    proposalSha256=sha(raw), childrenSha256=sha(out.read_bytes()),
    tokenizerSha256=sha((DEFAULT_EG2_ONNX_DIR / "tokenizer.json").read_bytes()),
    canonicalAuthority=False, productionAdmission=False, writesPerformed=False)
with (base / "wave48-dspy-token-windows-receipt-v1.json").open("x", encoding="utf8") as f:
    json.dump(report, f, indent=2); f.write("\n")
print(json.dumps(report))
