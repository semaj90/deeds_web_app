"""Independently check the proposed structural chunks against frozen page bytes."""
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
    original = json.loads((BASE / "receipt.json").read_bytes())
    proposal = json.loads((BASE / "structural-chunk-receipt-v1.json").read_bytes())
    raw = (BASE / "structural-chunk-proposals-v1.ndjson").read_bytes()
    pages_raw = (BASE / "pages.ndjson").read_bytes()
    if (sha(raw) != proposal["payloadSha256"] or sha(pages_raw) != original["pagePayloadSha256"]
            or sha(TOKENIZER.read_bytes()) != original["tokenizerSha256"]):
        raise ValueError("INPUT_BINDING")
    pages = {p["page"]: p["text"].encode() for p in map(json.loads, pages_raw.splitlines())}
    tok = Tokenizer.from_file(str(TOKENIZER))
    identities, sql_spans = set(), set()
    count = 0
    for c in map(json.loads, raw.splitlines()):
        page = pages[c["page"]]
        span = page[c["startByte"]:c["endByte"]]
        if (c["ordinal"] != count or c["candidateId"] in identities or span != c["text"].encode()
                or sha(span) != c["contentSha256"] or sha(page) != c["pageSha256"]
                or len(tok.encode(c["text"], add_special_tokens=False).ids) != c["tokens"]
                or not 0 < c["tokens"] <= 480 or c["sourceSha256"] != original["sourceSha256"]):
            raise ValueError("CHUNK_BINDING")
        identities.add(c["candidateId"])
        for sql in c["sqlCst"]:
            lo, hi = sql["startByte"], sql["endByte"]
            if not c["startByte"] <= lo < hi <= c["endByte"] or sha(page[lo:hi]) != sql["sha256"]:
                raise ValueError("SQL_BINDING")
            sql_spans.add((c["page"], lo, hi, sql["sha256"]))
        count += 1
    if count != proposal["chunks"]:
        raise ValueError("COUNT")
    result = {"schema": "atlas.wave48.pdf-structural-readback.v1", "chunksVerified": count,
              "uniqueContainedSqlSpans": len(sql_spans), "payloadSha256": sha(raw),
              "canonicalAuthority": False, "databaseWrites": False}
    with (BASE / "structural-chunk-readback-v1.json").open("x", encoding="utf8") as out:
        json.dump(result, out, indent=2)
    print(json.dumps(result))


if __name__ == "__main__":
    main()
