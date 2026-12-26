"""Independent PDF, UTF-8, tokenizer and SQL span verification."""
import hashlib
import json
from pathlib import Path
import sys
import fitz
from tokenizers import Tokenizer
from tree_sitter_language_pack import get_parser

ROOT = Path(__file__).resolve().parents[2]
BASE = ROOT / ".tmp/review/wave48-postgresql-local-index-v1"
PDF = ROOT / "docs/.okf/dev/raw/postgresql-pgvector/postgresql_18_A4.pdf"
TOK = ROOT / "models/embeddinggemma2/onnx-q8/tokenizer.json"
def sha(b):
    return hashlib.sha256(b).hexdigest()

def main():
    output = Path(sys.argv[1]) if len(sys.argv) > 1 else BASE / "independent-readback-v1.json"
    if output.parent.resolve() != BASE.resolve() or not output.name.startswith("independent-readback-v") or output.suffix != ".json":
        raise ValueError("SCRATCH_OUTPUT_REQUIRED")
    receipt = json.loads((BASE / "receipt.json").read_bytes())
    if (sha(PDF.read_bytes()) != receipt["sourceSha256"] or sha(TOK.read_bytes()) != receipt["tokenizerSha256"]
            or sha((BASE / "pages.ndjson").read_bytes()) != receipt["pagePayloadSha256"]
            or sha((BASE / "chunks.ndjson").read_bytes()) != receipt["chunkPayloadSha256"]):
        raise ValueError("ARTIFACT_CHANGED")
    doc, tok, parser = fitz.open(PDF), Tokenizer.from_file(str(TOK)), get_parser("sql")
    pages = {}
    for line in (BASE / "pages.ndjson").read_bytes().splitlines():
        p = json.loads(line)
        actual = doc[p["page"]-1].get_text(sort=True).strip()
        if p["text"] != actual or sha(actual.encode()) != p["sha256"] or p["page"] in pages:
            raise ValueError("PAGE_READBACK")
        pages[p["page"]] = actual.encode()
    count = sql_count = 0
    ids = set()
    for line in (BASE / "chunks.ndjson").read_bytes().splitlines():
        c = json.loads(line)
        page = pages[c["page"]]
        span = page[c["startByte"]:c["endByte"]]
        if (c["ordinal"] != count or c["candidateId"] in ids or sha(page) != c["pageSha256"]
                or span != c["text"].encode() or sha(span) != c["contentSha256"]
                or len(tok.encode(c["text"], add_special_tokens=False).ids) != c["tokens"] or c["tokens"] > 480):
            raise ValueError("CHUNK_READBACK")
        for s in c["sqlCst"]:
            sql = page[s["startByte"]:s["endByte"]]
            if sha(sql) != s["sha256"] or parser.parse(sql).root_node.has_error:
                raise ValueError("SQL_READBACK")
            sql_count += 1
        ids.add(c["candidateId"])
        count += 1
    if (len(pages), count, sql_count) != (receipt["pages"], receipt["chunks"], receipt["sqlCstProposals"]):
        raise ValueError("COUNT_READBACK")
    result = {"schema":"atlas.wave48.postgres-index-readback.v1", "pages":len(pages),
        "chunks":count, "sqlCstProposals":sql_count, "sourceSha256":receipt["sourceSha256"],
        "chunkPayloadSha256":receipt["chunkPayloadSha256"], "canonicalAuthority":False, "databaseWrites":False}
    with output.open("x", encoding="utf8") as f:
        json.dump(result, f, indent=2)
    print(json.dumps(result))

if __name__ == "__main__":
    main()
