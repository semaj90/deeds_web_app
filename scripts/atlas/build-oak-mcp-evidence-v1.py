"""Turn Firecrawl MCP captures into bounded, source-bound local document chunks."""
import hashlib
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))
from atlas_external_docs import chunk_document
from tokenizers import Tokenizer

BASE = ROOT / ".tmp/review"
TOKENIZER = ROOT / "models/embeddinggemma2/onnx-q8/tokenizer.json"


def sha(data):
    return hashlib.sha256(data).hexdigest()


def main():
    tok = Tokenizer.from_file(str(TOKENIZER))
    pages, chunks = [], []
    for name in ("oak-introduction-firecrawl-mcp-v1.json", "oak-glossary-firecrawl-mcp-v1.json"):
        raw = (BASE / name).read_bytes()
        capture = json.loads(raw)
        url, markdown = capture["url"], capture["markdown"]
        if (capture["metadata"]["statusCode"] != 200 or not url.startswith(
                "https://incatools.github.io/ontology-access-kit/") or not markdown.strip()):
            raise ValueError("CAPTURE_NOT_QUALIFIED")
        revision = "sha256:" + sha(markdown.encode())
        records = chunk_document(source_id="oaklib", source_revision=revision, source_url=url,
            title=capture["metadata"].get("title", "OAK"), text=markdown,
            maximum_chars=1200, overlap_chars=120, text_is_normalized=True)
        page = {"url": url, "revision": revision, "captureSha256": sha(raw),
                "productVersion": None, "markdown": markdown,
                "htmlSha256": sha(capture["html"].encode()) if capture.get("html") else None}
        pages.append(page)
        data = markdown.encode()
        for c in records:
            span = data[c.start_byte:c.end_byte]
            tokens = len(tok.encode(c.text, add_special_tokens=False).ids)
            if span != c.text.encode() or not 0 < tokens <= 512:
                raise ValueError("CHUNK_SPAN_OR_TOKEN_LIMIT")
            chunks.append({"ordinal": len(chunks), "sourceUrl": url, "sourceRevision": revision,
                "chunkId": c.chunk_id, "startByte": c.start_byte, "endByte": c.end_byte,
                "headingPath": c.heading_path, "text": c.text, "tokens": tokens,
                "contentSha256": sha(span), "apiSignatures": c.api_signatures})
    if len({c["chunkId"] for c in chunks}) != len(chunks):
        raise ValueError("DUPLICATE_CHUNK")
    result = {"schema": "atlas.oak-mcp-local-corpus.v1", "pages": pages, "chunks": chunks,
              "tokenizerSha256": sha(TOKENIZER.read_bytes()), "workspaceRevision": None,
              "canonicalAuthority": False, "productionAdmission": False}
    with (BASE / "oak-mcp-corpus-v1.json").open("x", encoding="utf8") as out:
        json.dump(result, out, indent=2, ensure_ascii=True)
    print(json.dumps({"pages": len(pages), "chunks": len(chunks),
                      "maxTokens": max(c["tokens"] for c in chunks)}))


if __name__ == "__main__":
    main()
