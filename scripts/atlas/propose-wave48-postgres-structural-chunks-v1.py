"""Propose SQL-aware PDF chunks without changing the scored token-window corpus."""
import hashlib
import json
from pathlib import Path

from tokenizers import Tokenizer

ROOT = Path(__file__).resolve().parents[2]
BASE = ROOT / ".tmp/review/wave48-postgresql-local-index-v1"
TOKENIZER = ROOT / "models/embeddinggemma2/onnx-q8/tokenizer.json"


def sha(b):
    return hashlib.sha256(b).hexdigest()


def main():
    receipt = json.loads((BASE / "receipt.json").read_bytes())
    pages_raw = (BASE / "pages.ndjson").read_bytes()
    chunks_raw = (BASE / "chunks.ndjson").read_bytes()
    if (sha(TOKENIZER.read_bytes()) != receipt["tokenizerSha256"]
            or sha(pages_raw) != receipt["pagePayloadSha256"]
            or sha(chunks_raw) != receipt["chunkPayloadSha256"]):
        raise ValueError("INPUT_BINDING")
    tok = Tokenizer.from_file(str(TOKENIZER))
    spans = {}
    for c in map(json.loads, chunks_raw.splitlines()):
        for s in c["sqlCst"]:
            spans.setdefault(c["page"], set()).add((s["startByte"], s["endByte"], s["sha256"]))
    count = protected = oversized = 0
    digest = hashlib.sha256()
    with (BASE / "structural-chunk-proposals-v1.ndjson").open("xb") as out:
        for page in map(json.loads, pages_raw.splitlines()):
            text = page["text"]
            data = text.encode()
            if sha(data) != page["sha256"]:
                raise ValueError("PAGE_DIGEST")
            offsets = tok.encode(text, add_special_tokens=False).offsets
            if not offsets:
                continue
            # Token boundaries are character offsets. Translate them to UTF-8 once.
            byte_at = [0]
            for char in text:
                byte_at.append(byte_at[-1] + len(char.encode()))
            starts = [byte_at[a] for a, _ in offsets]
            ends = [byte_at[b] for _, b in offsets]
            sql = sorted(spans.get(page["page"], set()))
            for lo, hi, digest_sql in sql:
                if sha(data[lo:hi]) != digest_sql:
                    raise ValueError("SQL_DIGEST")
            start = 0
            while start < len(offsets):
                stop = min(start + 480, len(offsets))
                # Move the boundary left if it would bisect a recognized statement.
                while stop > start + 1 and stop < len(offsets) and any(
                        lo < starts[stop] < hi for lo, hi, _ in sql):
                    stop -= 1
                if stop == start + 1 and stop < len(offsets) and any(
                        lo < starts[stop] < hi for lo, hi, _ in sql):
                    stop = min(start + 480, len(offsets))
                    oversized += 1
                a, b = offsets[start][0], offsets[stop - 1][1]
                lo, hi = byte_at[a], byte_at[b]
                part = text[a:b]
                n = len(tok.encode(part, add_special_tokens=False).ids)
                if n > 480 or data[lo:hi] != part.encode() or stop <= start:
                    raise ValueError("CHUNK_BOUNDARY")
                included = [{"startByte": x, "endByte": y, "sha256": h}
                            for x, y, h in sql if lo <= x and y <= hi]
                protected += len(included)
                identity = sha(json.dumps([receipt["sourceSha256"], page["page"], page["sha256"],
                    lo, hi, sha(part.encode())], separators=(",", ":")).encode())
                row = {"ordinal": count, "candidateId": identity, "page": page["page"],
                    "sourceSha256": receipt["sourceSha256"], "pageSha256": page["sha256"],
                    "startByte": lo, "endByte": hi, "text": part, "tokens": n,
                    "contentSha256": sha(part.encode()), "sqlCst": included, "authority": "PROPOSAL_ONLY"}
                line = (json.dumps(row, ensure_ascii=True, separators=(",", ":")) + "\n").encode()
                out.write(line)
                digest.update(line)
                count += 1
                if stop == len(offsets):
                    break
                next_start = max(start + 1, stop - 64)
                while next_start > start + 1 and any(x < starts[next_start] < y for x, y, _ in sql):
                    next_start -= 1
                start = next_start
    result = {"schema": "atlas.wave48.pdf-structural-proposal.v1", "chunks": count,
              "containedSqlObservationsIncludingOverlap": protected, "oversizeBoundaryCases": oversized,
              "sourceSha256": receipt["sourceSha256"], "tokenizerSha256": receipt["tokenizerSha256"],
              "payloadSha256": digest.hexdigest(), "canonicalAuthority": False, "databaseWrites": False}
    with (BASE / "structural-chunk-receipt-v1.json").open("x", encoding="utf8") as out:
        json.dump(result, out, indent=2)
    print(json.dumps(result))


if __name__ == "__main__":
    main()
