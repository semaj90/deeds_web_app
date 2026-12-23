"""Independently compare the admission projection with frozen source proposals."""
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
BASE = ROOT / ".tmp/review/wave48-dspy-ingestion-v2"
SOURCE = ROOT / ".tmp/review/dspy-versioned-chunks-20261220-v2"
SNAPSHOT = ROOT / ".okf/docs/dspy/snapshots/20261218T045258Z-053564a1211d"


def sha(data):
    return "sha256:" + hashlib.sha256(data).hexdigest()


def main():
    receipt = json.loads((BASE / "receipt.json").read_bytes())
    manifest_bytes = (SNAPSHOT / "manifest.json").read_bytes()
    source_bytes = (SOURCE / "chunks.ndjson").read_bytes()
    projected = (BASE / "pages.ndjson").read_bytes()
    if (sha(manifest_bytes) != receipt["manifestSha256"] or sha(source_bytes) != receipt["sourceProposalSha256"]
            or sha(projected) != receipt["pagesSha256"]):
        raise ValueError("ARTIFACT_DIGEST")
    manifest = json.loads(manifest_bytes)
    pages = {p["canonicalUrl"]: p for p in manifest["pages"]}
    original = {}
    for line in source_bytes.splitlines():
        c = json.loads(line)["chunk"]
        if c["chunk_id"] in original:
            raise ValueError("DUPLICATE_SOURCE_CHUNK")
        original[c["chunk_id"]] = c
    seen, urls = set(), set()
    for line in projected.splitlines():
        item = json.loads(line)
        url = item["page"]["url"]
        if url in urls or url not in pages:
            raise ValueError("PAGE_IDENTITY")
        urls.add(url)
        ref = (SNAPSHOT / pages[url]["artifactRefs"]["normalizedText"]).resolve()
        if not ref.is_relative_to(SNAPSHOT.resolve()):
            raise ValueError("ARTIFACT_SCOPE")
        data = ref.read_bytes()
        if sha(data) != pages[url]["normalizedTextSha256"] or hashlib.sha256(data).hexdigest() != item["page"]["contentHash"]:
            raise ValueError("PAGE_DIGEST")
        for c in item["chunks"]:
            key = c["chunkId"]
            src = original[key]
            start, end = c["startByte"], c["endByte"]
            if (key in seen or src["source_url"] != url or src["source_revision"] != item["page"]["evidenceRevision"]
                    or src["chunk_evidence_revision"] != c["evidenceRevision"] or src["ordinal"] != c["ordinal"]
                    or (start, end) != (src["start_byte"], src["end_byte"]) or not 0 <= start < end <= len(data)
                    or data[start:end] != c["text"].encode() or sha(data[start:end]).removeprefix("sha256:") != c["chunkChecksum"]
                    or len(data[:start].decode().encode("utf-16-le")) // 2 != c["startChar"]
                    or len(data[:end].decode().encode("utf-16-le")) // 2 != c["endChar"]):
                raise ValueError("CHUNK_READBACK")
            seen.add(key)
    if len(urls) != receipt["pages"] or seen != set(original) or len(seen) != receipt["chunks"]:
        raise ValueError("COVERAGE")
    print(json.dumps({"verifiedPages": len(urls), "verifiedChunks": len(seen), "pagesSha256": sha(projected)}))


if __name__ == "__main__":
    main()
